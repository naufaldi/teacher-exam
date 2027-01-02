import type { SqlClient } from "@effect/sql/SqlClient"
import { documentChunks, pdfUploads } from "@teacher-exam/db"
import { and, eq, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../../api/errors/http"
import { runDb } from "../../api/lib/db-effect"
import { DbClient } from "../../api/services/db"

export interface ChunkFilters {
  readonly docId: string
  readonly ownerUserId: string
}

const CHUNK_PAGE_SIZE = 100
const MAX_SCANNED_CHUNKS = 1200

interface StoredChunk {
  readonly content: string
  readonly metadata: Record<string, unknown>
}

interface LoadedChunks {
  readonly chunks: ReadonlyArray<StoredChunk>
  readonly scanned: number
  readonly capped: boolean
}

/** Reads the chunks of a live teacher PDF owned by `ownerUserId`, in insertion order, up to `MAX_SCANNED_CHUNKS`. */
export function loadDocumentChunks(
  { docId, ownerUserId }: ChunkFilters
): Effect.Effect<LoadedChunks, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rowid = sql<number>`${documentChunks}.rowid`
    const chunks: Array<StoredChunk> = []
    const docCondition = and(
      eq(documentChunks.source, "teacher_pdf"),
      eq(documentChunks.docId, docId),
      sql`exists (select 1 from ${pdfUploads} where ${pdfUploads.id} = ${docId} and ${pdfUploads.userId} = ${ownerUserId} and ${pdfUploads.deletedAt} is null)`
    )
    let after = 0
    let capped = false
    while (!capped) {
      const requested = Math.min(CHUNK_PAGE_SIZE, MAX_SCANNED_CHUNKS - chunks.length)
      const rows = yield* runDb(
        db
          .select({ rowid, content: documentChunks.content, metadata: documentChunks.metadata })
          .from(documentChunks)
          .where(and(docCondition, sql`${documentChunks}.rowid > ${after}`))
          .orderBy(rowid)
          .limit(requested)
      )
      for (const row of rows) {
        chunks.push({ content: row.content, metadata: (row.metadata ?? {}) as Record<string, unknown> })
      }
      const last = rows[rows.length - 1]
      if (last === undefined || rows.length < requested) break
      after = Number(last.rowid)
      capped = chunks.length >= MAX_SCANNED_CHUNKS
    }
    return { chunks, scanned: chunks.length, capped }
  })
}
