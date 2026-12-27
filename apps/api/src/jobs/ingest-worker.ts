import type { SqlClient } from "@effect/sql/SqlClient"
import { documentChunks, ingestJobs, pdfUploads } from "@teacher-exam/db"
import { and, eq, exists, isNull, lt, or } from "drizzle-orm"
import { Data, Effect, Match } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { batches, writeBatch } from "../api/lib/write-batch"
import { DbClient } from "../api/services/db"
import type { ObjectStorageError } from "../api/services/object-storage"
import { ObjectStorage } from "../api/services/object-storage"
import { DEFAULT_STALE_RUNNING_JOB_MS } from "../lib/generation-job-service"
import { PDF_PAGE_CAP_MESSAGE, SCANNED_PDF_MESSAGE } from "../lib/pdf-limits"
import { extractPdfText } from "../lib/pdf-text-extract"
import { chunkPdfPages } from "../lib/retrieval/chunk-text"
import { embedText } from "../lib/retrieval/embed"

export class IngestJobError extends Data.TaggedError("IngestJobError")<{
  message: string
}> {}

export function enqueueIngestJob(
  pdfUploadId: string
): Effect.Effect<string, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const jobId = crypto.randomUUID()
    yield* runDb(
      db.insert(ingestJobs).values({
        id: jobId,
        pdfUploadId,
        status: "queued"
      })
    )
    return jobId
  })
}

function availableForIngest(now: Date) {
  return or(
    eq(ingestJobs.status, "queued"),
    and(
      eq(ingestJobs.status, "running"),
      lt(ingestJobs.startedAt, new Date(now.getTime() - DEFAULT_STALE_RUNNING_JOB_MS))
    )
  )
}

export function runIngestJob(
  pdfUploadId: string,
  jobId: string
): Effect.Effect<
  boolean,
  IngestJobError | ApiDatabaseError | ObjectStorageError,
  DbClient | ObjectStorage | SqlClient
> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const storage = yield* ObjectStorage
    const startedAt = new Date()
    const claim = yield* runDb(
      db.update(ingestJobs).set({ status: "running", startedAt })
        .where(and(eq(ingestJobs.id, jobId), eq(ingestJobs.pdfUploadId, pdfUploadId), availableForIngest(startedAt)))
        .returning({ id: ingestJobs.id })
    )
    if (!claim.length) return false

    const lease = db.select({ id: ingestJobs.id }).from(ingestJobs).where(and(
      eq(ingestJobs.id, jobId),
      eq(ingestJobs.status, "running"),
      eq(ingestJobs.startedAt, startedAt)
    ))
    const activeUpload = and(eq(pdfUploads.id, pdfUploadId), isNull(pdfUploads.deletedAt))
    const ingest = Effect.gen(function*() {
      const rows = yield* runDb(
        db.update(pdfUploads).set({ status: "processing", errorMessage: null })
          .where(and(activeUpload, exists(lease))).returning({ storageKey: pdfUploads.storageKey })
      )
      const row = rows[0]
      if (!row) return yield* Effect.fail(new IngestJobError({ message: "PDF upload not found" }))
      const bytes = yield* storage.getObject(row.storageKey)
      const extractResult = yield* Effect.tryPromise({
        try: () => extractPdfText(bytes),
        catch: (cause) => new IngestJobError({ message: cause instanceof Error ? cause.message : String(cause) })
      })
      if (extractResult._tag !== "ok") {
        const message = Match.value(extractResult).pipe(
          Match.tag("too_many_pages", () => PDF_PAGE_CAP_MESSAGE),
          Match.tag("scanned", () => SCANNED_PDF_MESSAGE),
          Match.exhaustive
        )
        return yield* Effect.fail(new IngestJobError({ message }))
      }
      const chunks = chunkPdfPages(extractResult.pages)
      const readyAt = new Date()
      const activeLease = db.select({ id: pdfUploads.id }).from(pdfUploads).where(and(activeUpload, exists(lease)))
      yield* writeBatch([
        db.delete(documentChunks).where(eq(documentChunks.docId, pdfUploadId)),
        ...batches(db, chunks, 6).map((batch) =>
          db.insert(documentChunks).values(batch.map((chunk) => ({
            docId: pdfUploadId,
            source: "teacher_pdf" as const,
            content: chunk.content,
            metadata: chunk.metadata,
            embedding: [...embedText(chunk.content)]
          })))
        ),
        db.update(pdfUploads).set({
          status: "ready",
          readyAt,
          pageCount: extractResult.pageCount,
          extractedText: extractResult.text.slice(0, 100_000),
          errorMessage: null
        }).where(activeUpload),
        db.update(ingestJobs).set({ status: "completed", finishedAt: readyAt }).where(eq(ingestJobs.id, jobId))
      ], activeLease)
    })
    yield* ingest.pipe(Effect.tapError((error) => {
      const message = error instanceof IngestJobError ? error.message : "Ingest failed"
      return writeBatch([
        db.update(pdfUploads).set({ status: "failed", errorMessage: message }).where(activeUpload),
        db.update(ingestJobs).set({ status: "failed", error: message, finishedAt: new Date() }).where(
          eq(ingestJobs.id, jobId)
        )
      ], lease)
    }))
    return true
  })
}

export function processQueuedIngestJobs(
  limit = 3
): Effect.Effect<
  number,
  IngestJobError | ApiDatabaseError | ObjectStorageError,
  DbClient | ObjectStorage | SqlClient
> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const queued = yield* runDb(
      db
        .select()
        .from(ingestJobs)
        .where(availableForIngest(new Date()))
        .orderBy(ingestJobs.createdAt)
        .limit(limit)
    )

    let processed = 0
    for (const job of queued) {
      const result = yield* Effect.either(runIngestJob(job.pdfUploadId, job.id))
      if (result._tag === "Left" || result.right) processed += 1
    }
    return processed
  })
}
