import type { SqlClient } from "@effect/sql/SqlClient"
import { documentChunks, fileDeletions, pdfUploads, user } from "@teacher-exam/db"
import { and, eq, inArray, isNull, lte, or, type SQL, sql } from "drizzle-orm"
import { Effect, Exit } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { writeBatch } from "../api/lib/write-batch"
import { type AppDb, DbClient } from "../api/services/db"
import { ObjectStorage } from "../api/services/object-storage"

type Write = Parameters<typeof writeBatch>[0][number]

const REMOVAL_TIMEOUT = "10 seconds"
const REMOVAL_CONCURRENCY = 5
const REMOVAL_BATCH = 20
const FIRST_RETRY_MS = 60_000
const MAX_RETRY_DOUBLINGS = 8
const ABANDONED_UPLOAD_MS = 60 * 60 * 1000

function eraseContentWrites(db: AppDb, uploads: SQL | undefined): ReadonlyArray<Write> {
  const now = Date.now()
  return [
    db.insert(fileDeletions).select(
      db.select({
        storageKey: pdfUploads.storageKey,
        attempts: sql<number>`0`.as("attempts"),
        nextAttemptAt: sql<number>`${now}`.as("next_attempt_at"),
        createdAt: sql<number>`${now}`.as("created_at")
      }).from(pdfUploads).where(uploads)
    ).onConflictDoNothing(),
    db.delete(documentChunks).where(and(
      eq(documentChunks.source, "teacher_pdf"),
      inArray(documentChunks.docId, db.select({ id: pdfUploads.id }).from(pdfUploads).where(uploads))
    ))
  ]
}

/** Erases a PDF's content and marks it deleted. The last write changes one row only if the PDF was still active. */
export function deletePdfWrites(db: AppDb, pdfUploadId: string): ReadonlyArray<Write> {
  const active = and(eq(pdfUploads.id, pdfUploadId), isNull(pdfUploads.deletedAt))
  return [
    ...eraseContentWrites(db, active),
    db.update(pdfUploads).set({ deletedAt: new Date(), extractedText: null, errorMessage: null }).where(active)
  ]
}

/** Deletes a teacher with all their PDF content after running `extra`. False means no such teacher, nothing erased. */
export function deleteTeacher(
  userId: string,
  extra: ReadonlyArray<Write> = []
): Effect.Effect<boolean, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const teacher = and(eq(user.id, userId), eq(user.role, "teacher"))
    const uploads = inArray(pdfUploads.userId, db.select({ id: user.id }).from(user).where(teacher))
    const results = yield* writeBatch([
      ...extra,
      ...eraseContentWrites(db, uploads),
      db.delete(user).where(teacher).returning({ id: user.id })
    ])
    const deleted = results.at(-1)
    return Array.isArray(deleted) && deleted.length > 0
  })
}

/** Schedules removal of a file that is about to be stored, in case its upload never completes. */
export function guardUploadedFile(storageKey: string): Effect.Effect<void, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    yield* runDb(
      db.insert(fileDeletions).values({ storageKey, nextAttemptAt: new Date(Date.now() + ABANDONED_UPLOAD_MS) })
    )
  })
}

/**
 * Makes sure a file whose upload did not finish is still scheduled for removal, even if cleanup ran or is running
 * while the file was being stored. Raising `attempts` voids that cleanup's claim and stops the upload being saved
 * later. Does nothing for a saved upload, so a lost reply after the save is safe.
 */
export function rescheduleUnsavedFile(pdfUploadId: string, storageKey: string): Effect.Effect<void, never, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const now = Date.now()
    yield* runDb(
      db.insert(fileDeletions).select(sql`
        select ${storageKey}, 1, ${now + ABANDONED_UPLOAD_MS}, ${now}
        where not exists (select 1 from ${pdfUploads} where ${pdfUploads.id} = ${pdfUploadId})
      `).onConflictDoUpdate({
        target: fileDeletions.storageKey,
        set: { attempts: sql`${fileDeletions.attempts} + 1`, nextAttemptAt: new Date(now + ABANDONED_UPLOAD_MS) }
      })
    )
  }).pipe(Effect.ignore)
}

/** Runs `write` and cancels the scheduled removal together, unless removal has already started. */
export function keepUploadedFile(
  storageKey: string,
  write: Write
): Effect.Effect<void, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    yield* writeBatch(
      [write, db.delete(fileDeletions).where(eq(fileDeletions.storageKey, storageKey))],
      db.select({ key: fileDeletions.storageKey }).from(fileDeletions)
        .where(and(eq(fileDeletions.storageKey, storageKey), eq(fileDeletions.attempts, 0)))
    )
  })
}

/** `scheduled` matches the row to drop once the file is gone. */
type Removal = { readonly storageKey: string; readonly scheduled: SQL | undefined }

function removeFiles(
  removals: ReadonlyArray<Removal>
): Effect.Effect<void, ApiDatabaseError, DbClient | ObjectStorage> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const storage = yield* ObjectStorage
    const exits = yield* Effect.forEach(
      removals,
      ({ storageKey }) => Effect.exit(storage.deleteObject(storageKey).pipe(Effect.timeout(REMOVAL_TIMEOUT))),
      { concurrency: REMOVAL_CONCURRENCY }
    )
    const removed = removals.filter((_, index) => Exit.isSuccess(exits[index]!))
    if (removed.length > 0) {
      yield* runDb(db.delete(fileDeletions).where(or(...removed.map(({ scheduled }) => scheduled))))
    }
    if (removed.length < removals.length) {
      yield* Effect.logWarning(
        `file removal failed for ${removals.length - removed.length} of ${removals.length} files, will retry`
      )
    }
  })
}

/** Removes a file whose deletion is already committed. Never fails: the scheduled removal covers any problem. */
export function removeDeletedFileNow(storageKey: string): Effect.Effect<void, never, DbClient | ObjectStorage> {
  return removeFiles([{ storageKey, scheduled: eq(fileDeletions.storageKey, storageKey) }]).pipe(Effect.ignore)
}

/**
 * Claiming a row schedules its next attempt before the file is touched, so a crash is retried like a failure.
 * Removing a missing file succeeds, so overlapping runs are harmless.
 */
export function processFileDeletions(): Effect.Effect<void, ApiDatabaseError, DbClient | ObjectStorage> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const now = Date.now()
    const due = db.select({ key: fileDeletions.storageKey }).from(fileDeletions)
      .where(lte(fileDeletions.nextAttemptAt, new Date(now)))
      .orderBy(fileDeletions.nextAttemptAt)
      .limit(REMOVAL_BATCH)
    const claimed = yield* runDb(
      db.update(fileDeletions).set({
        attempts: sql`${fileDeletions.attempts} + 1`,
        nextAttemptAt: sql`${now} + (${FIRST_RETRY_MS} << min(${fileDeletions.attempts}, ${MAX_RETRY_DOUBLINGS}))`
      }).where(inArray(fileDeletions.storageKey, due)).returning({
        storageKey: fileDeletions.storageKey,
        attempts: fileDeletions.attempts,
        nextAttemptAt: fileDeletions.nextAttemptAt
      })
    )
    if (claimed.length > 0) {
      yield* removeFiles(claimed.map((claim) => ({
        storageKey: claim.storageKey,
        scheduled: and(
          eq(fileDeletions.storageKey, claim.storageKey),
          eq(fileDeletions.attempts, claim.attempts),
          eq(fileDeletions.nextAttemptAt, claim.nextAttemptAt)
        )
      })))
    }
  })
}
