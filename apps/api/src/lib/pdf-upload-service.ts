import type { SqlClient } from "@effect/sql/SqlClient"
import { documentChunks, pdfUploads } from "@teacher-exam/db"
import {
  type PdfUploadDetail,
  PdfUploadIdSchema,
  type PdfUploadListResponse,
  type PdfUploadResponse,
  type PdfUploadSummary
} from "@teacher-exam/shared"
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { Data, Effect, Schema } from "effect"
import { ParseSpeeds } from "pdf-lib"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { writeBatch } from "../api/lib/write-batch"
import { DbClient } from "../api/services/db"
import type { ObjectStorageError } from "../api/services/object-storage"
import { ObjectStorage } from "../api/services/object-storage"
import { enqueueIngestJob, runIngestJob, tryIngestNow } from "../jobs/ingest-worker"
import {
  deletePdfWrites,
  guardUploadedFile,
  keepUploadedFile,
  removeDeletedFileNow,
  rescheduleUnsavedFile
} from "./pdf-deletion"
import { PDF_PAGE_CAP, PDF_PAGE_CAP_MESSAGE } from "./pdf-limits"
import { buildPdfStorageKey } from "./pdf-storage-keys"
import { readPdfPageCount } from "./pdf-text-extract"

export const MAX_PDF_BYTES = 10 * 1024 * 1024
export const PDF_TOO_LARGE_MESSAGE = "Ukuran PDF maksimal 10 MB."

function hasPdfMagicBytes(bytes: Buffer): boolean {
  return (
    bytes.length >= 4
    && bytes[0] === 0x25
    && bytes[1] === 0x50
    && bytes[2] === 0x44
    && bytes[3] === 0x46
  )
}

export class PdfUploadValidationError extends Data.TaggedError("PdfUploadValidationError")<{
  status: 400 | 403 | 404 | 409 | 413 | 415
  message: string
}> {}

/** A PDF whose bytes are already in memory. `content` is stored as is, so it must not be modified afterwards. */
export type ReceivedPdf = {
  readonly name: string
  readonly type: string
  readonly content: Buffer
}

export function validatePdfUploadFile(
  file: File | ReceivedPdf,
  pageCountSpeed: ParseSpeeds = ParseSpeeds.Slow
): Effect.Effect<Buffer, PdfUploadValidationError> {
  return Effect.gen(function*() {
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 415, message: "Hanya file PDF yang didukung." })
      )
    }
    const size = "content" in file ? file.content.length : file.size
    if (size > MAX_PDF_BYTES) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 413, message: PDF_TOO_LARGE_MESSAGE })
      )
    }
    const bytes = "content" in file ? file.content : Buffer.from(yield* Effect.promise(() => file.arrayBuffer()))
    if (bytes.length === 0) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 415, message: "File PDF kosong." })
      )
    }
    if (!hasPdfMagicBytes(bytes)) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 415, message: "File bukan PDF yang valid." })
      )
    }
    const pageCount = yield* Effect.tryPromise({
      try: () => readPdfPageCount(bytes, pageCountSpeed),
      catch: () => new PdfUploadValidationError({ status: 415, message: "File bukan PDF yang valid." })
    })
    if (pageCount > PDF_PAGE_CAP) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 413, message: PDF_PAGE_CAP_MESSAGE })
      )
    }
    return bytes
  })
}

type Upload = typeof pdfUploads.$inferSelect

function toSummary(
  row: Pick<Upload, "id" | "status" | "fileName" | "fileSize" | "uploadedAt" | "readyAt">
): PdfUploadSummary {
  return {
    id: Schema.decodeSync(PdfUploadIdSchema)(row.id),
    status: row.status,
    filename: row.fileName,
    fileSize: row.fileSize,
    createdAt: row.uploadedAt.toISOString(),
    ...(row.readyAt ? { readyAt: row.readyAt.toISOString() } : {})
  }
}

export function listPdfUploads(userId: string): Effect.Effect<PdfUploadListResponse, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rows = yield* runDb(
      db
        .select({
          id: pdfUploads.id,
          status: pdfUploads.status,
          fileName: pdfUploads.fileName,
          fileSize: pdfUploads.fileSize,
          uploadedAt: pdfUploads.uploadedAt,
          readyAt: pdfUploads.readyAt
        })
        .from(pdfUploads)
        .where(and(eq(pdfUploads.userId, userId), isNull(pdfUploads.deletedAt)))
        .orderBy(desc(pdfUploads.uploadedAt))
    )
    return { items: rows.map((row) => toSummary(row)) }
  })
}

function findPagesWithoutText(
  row: Pick<Upload, "id" | "status" | "pageCount">
): Effect.Effect<ReadonlyArray<number> | undefined, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    if (row.status !== "ready" || row.pageCount === null) return undefined
    const db = yield* DbClient
    const rows = yield* runDb(
      db
        .select({ page: sql<number | null>`json_extract(${documentChunks.metadata}, '$.page')` })
        .from(documentChunks)
        .where(and(eq(documentChunks.docId, row.id), eq(documentChunks.source, "teacher_pdf")))
        .groupBy(sql`1`)
    )
    const readable = new Set(rows.map(({ page }) => page))
    if (readable.size === 0 || readable.has(null)) return undefined
    return Array.from({ length: row.pageCount }, (_, index) => index + 1).filter((page) => !readable.has(page))
  })
}

function findActiveOwnedUpload(userId: string, pdfUploadId: string) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rows = yield* runDb(
      db
        .select({
          id: pdfUploads.id,
          userId: pdfUploads.userId,
          status: pdfUploads.status,
          fileName: pdfUploads.fileName,
          storageKey: pdfUploads.storageKey,
          pageCount: pdfUploads.pageCount,
          errorMessage: pdfUploads.errorMessage,
          uploadedAt: pdfUploads.uploadedAt,
          readyAt: pdfUploads.readyAt
        })
        .from(pdfUploads)
        .where(and(eq(pdfUploads.id, pdfUploadId), isNull(pdfUploads.deletedAt)))
        .limit(1)
    )
    const row = rows[0]
    if (!row || row.userId !== userId) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 404, message: "PDF tidak ditemukan." })
      )
    }
    return { db, row }
  })
}

export function getPdfUploadDetail(
  userId: string,
  pdfUploadId: string
): Effect.Effect<PdfUploadDetail, PdfUploadValidationError | ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const { row } = yield* findActiveOwnedUpload(userId, pdfUploadId)
    const pagesWithoutText = yield* findPagesWithoutText(row)
    return {
      id: Schema.decodeSync(PdfUploadIdSchema)(row.id),
      status: row.status,
      filename: row.fileName,
      ...(row.pageCount !== null ? { pageCount: row.pageCount } : {}),
      ...(pagesWithoutText !== undefined ? { pagesWithoutText } : {}),
      ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
      createdAt: row.uploadedAt.toISOString(),
      ...(row.readyAt ? { readyAt: row.readyAt.toISOString() } : {})
    }
  })
}

export function softDeletePdfUpload(
  userId: string,
  pdfUploadId: string
): Effect.Effect<void, PdfUploadValidationError | ApiDatabaseError, DbClient | ObjectStorage | SqlClient> {
  return Effect.gen(function*() {
    const { db, row } = yield* findActiveOwnedUpload(userId, pdfUploadId)
    yield* writeBatch(deletePdfWrites(db, pdfUploadId))
    yield* removeDeletedFileNow(row.storageKey)
  })
}

/** Stores an upload and queues its ingest. With `ingestNow` the response is `ready` when ingest succeeds at once. */
export function createPdfUpload(
  userId: string,
  file: File | ReceivedPdf,
  pageCountSpeed: ParseSpeeds = ParseSpeeds.Slow,
  ingestNow = false
): Effect.Effect<
  PdfUploadResponse,
  PdfUploadValidationError | ObjectStorageError | ApiDatabaseError,
  DbClient | ObjectStorage | SqlClient
> {
  return Effect.gen(function*() {
    const bytes = yield* validatePdfUploadFile(file, pageCountSpeed)
    const db = yield* DbClient
    const storage = yield* ObjectStorage
    const docId = crypto.randomUUID()
    const brandedId = Schema.decodeSync(PdfUploadIdSchema)(docId)
    const storageKey = buildPdfStorageKey(userId, docId)
    const now = new Date()

    yield* guardUploadedFile(storageKey)
    yield* Effect.gen(function*() {
      yield* storage.putObject(storageKey, bytes, "application/pdf")
      yield* keepUploadedFile(
        storageKey,
        db.insert(pdfUploads).values({
          id: docId,
          userId,
          fileName: file.name,
          fileSize: bytes.length,
          storageKey,
          status: "uploaded",
          uploadedAt: now
        })
      )
    }).pipe(Effect.onError(() => rescheduleUnsavedFile(docId, storageKey)))

    const jobId = yield* enqueueIngestJob(docId)

    const syncIngest = !ingestNow && (process.env["DEV_INGEST_SYNC"] === "1" || process.env["NODE_ENV"] === "test")
    if (syncIngest) {
      const ingestResult = yield* Effect.either(runIngestJob(docId, jobId))
      if (ingestResult._tag === "Left") {
        return yield* Effect.fail(
          new PdfUploadValidationError({
            status: 415,
            message: ingestResult.left instanceof Error ? ingestResult.left.message : "Ingest gagal"
          })
        )
      }
      const detail = yield* getPdfUploadDetail(userId, docId)
      return {
        id: brandedId,
        status: detail.status,
        filename: file.name,
        createdAt: now.toISOString()
      }
    }

    const ready = ingestNow && (yield* tryIngestNow(docId, jobId, bytes))

    return {
      id: brandedId,
      status: ready ? "ready" as const : "processing" as const,
      filename: file.name,
      createdAt: now.toISOString()
    }
  })
}

export function requireOwnedPdfUpload(
  userId: string,
  pdfUploadId: string
): Effect.Effect<void, PdfUploadValidationError | ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rows = yield* runDb(
      db
        .select({ userId: pdfUploads.userId, deletedAt: pdfUploads.deletedAt })
        .from(pdfUploads)
        .where(eq(pdfUploads.id, pdfUploadId))
        .limit(1)
    )
    const row = rows[0]
    if (!row || row.userId !== userId || row.deletedAt !== null) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 404, message: "PDF tidak ditemukan." })
      )
    }
  })
}

function findReadyPdfUpload(
  userId: string,
  pdfUploadId: string
): Effect.Effect<Pick<Upload, "storageKey" | "fileName">, PdfUploadValidationError | ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient

    const rows = yield* runDb(
      db
        .select({
          userId: pdfUploads.userId,
          deletedAt: pdfUploads.deletedAt,
          status: pdfUploads.status,
          storageKey: pdfUploads.storageKey,
          fileName: pdfUploads.fileName
        })
        .from(pdfUploads)
        .where(eq(pdfUploads.id, pdfUploadId))
        .limit(1)
    )
    const row = rows[0]
    if (!row || row.userId !== userId || row.deletedAt !== null) {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 404, message: "PDF tidak ditemukan." })
      )
    }
    if (row.status === "processing" || row.status === "uploaded") {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 409, message: "PDF masih diproses." })
      )
    }
    if (row.status === "failed") {
      return yield* Effect.fail(
        new PdfUploadValidationError({
          status: 409,
          message: "PDF gagal diproses. Upload ulang atau hapus dari perpustakaan."
        })
      )
    }
    if (row.status !== "ready") {
      return yield* Effect.fail(
        new PdfUploadValidationError({ status: 409, message: "PDF masih diproses." })
      )
    }
    return row
  })
}

export function verifyReadyPdfUpload(
  userId: string,
  pdfUploadId: string
): Effect.Effect<void, PdfUploadValidationError | ObjectStorageError | ApiDatabaseError, DbClient | ObjectStorage> {
  return Effect.gen(function*() {
    const row = yield* findReadyPdfUpload(userId, pdfUploadId)
    const storage = yield* ObjectStorage
    yield* storage.requireObject(row.storageKey)
  })
}

export function loadReadyPdfUpload(
  userId: string,
  pdfUploadId: string
): Effect.Effect<
  { bytes: Buffer; fileName: string },
  PdfUploadValidationError | ObjectStorageError | ApiDatabaseError,
  DbClient | ObjectStorage
> {
  return Effect.gen(function*() {
    const row = yield* findReadyPdfUpload(userId, pdfUploadId)
    const storage = yield* ObjectStorage
    const bytes = yield* storage.getObject(row.storageKey)
    return { bytes, fileName: row.fileName }
  })
}
