import type { SqlClient } from "@effect/sql/SqlClient"
import { documentChunks, pdfUploads } from "@teacher-exam/db"
import { and, eq, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../../api/errors/http"
import { runDb } from "../../api/lib/db-effect"
import { DbClient } from "../../api/services/db"
import { cosineSimilarity, embedText } from "./embed"
import { makeWordRanking } from "./word-ranking"

export interface RetrievalChunk {
  readonly id: string
  readonly content: string
  readonly metadata: Record<string, unknown>
  readonly score: number
}

export type ChunkFilters =
  | {
    readonly source: "corpus"
    readonly docIds: ReadonlyArray<string>
    readonly babNumbers?: ReadonlyArray<string> | undefined
  }
  | {
    readonly source: "teacher_pdf"
    readonly docIds: ReadonlyArray<string>
    readonly ownerUserId: string
  }

export interface RankedChunks {
  readonly perQuery: ReadonlyArray<ReadonlyArray<RetrievalChunk>>
  readonly scanned: number
  readonly capped: boolean
}

const TOP_K = 15
export const CHUNK_PAGE_SIZE = 100
export const MAX_SCANNED_CHUNKS = 1200

function insertTopK(top: Array<RetrievalChunk>, chunk: RetrievalChunk, topK: number): void {
  if (top.length >= topK && chunk.score <= (top[top.length - 1]?.score ?? -Infinity)) return
  let index = top.length
  while (index > 0 && (top[index - 1]?.score ?? 0) < chunk.score) index--
  top.splice(index, 0, chunk)
  if (top.length > topK) top.pop()
}

export function rankDocumentChunks(
  filters: ChunkFilters,
  queries: ReadonlyArray<string>,
  topK = TOP_K
): Effect.Effect<RankedChunks, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rowid = sql<number>`${documentChunks}.rowid`
    const isTeacherPdf = filters.source === "teacher_pdf"
    const queryVectors = isTeacherPdf ? [] : queries.map((query) => embedText(query))
    const wordRanking = makeWordRanking(isTeacherPdf ? queries : [])
    const pdfChunks: Array<Omit<RetrievalChunk, "score">> = []
    const tops = queries.map((): Array<RetrievalChunk> => [])
    const babSet = filters.source === "corpus" && filters.babNumbers !== undefined
      ? new Set(filters.babNumbers.map((bab) => String(bab)))
      : null

    let scanned = 0
    let capped = false
    for (const docId of filters.docIds) {
      const docCondition = filters.source === "teacher_pdf"
        ? and(
          eq(documentChunks.docId, docId),
          sql`exists (select 1 from ${pdfUploads} where ${pdfUploads.id} = ${docId} and ${pdfUploads.userId} = ${filters.ownerUserId} and ${pdfUploads.deletedAt} is null)`
        )
        : eq(documentChunks.docId, docId)
      let after = 0
      while (!capped) {
        const requested = Math.min(CHUNK_PAGE_SIZE, MAX_SCANNED_CHUNKS - scanned)
        const rows = yield* runDb(
          db
            .select({
              rowid,
              id: documentChunks.id,
              content: documentChunks.content,
              metadata: documentChunks.metadata,
              embedding: isTeacherPdf ? sql<null>`null` : documentChunks.embedding
            })
            .from(documentChunks)
            .where(
              and(eq(documentChunks.source, filters.source), docCondition, sql`${documentChunks}.rowid > ${after}`)
            )
            .orderBy(rowid)
            .limit(requested)
        )
        for (const row of rows) {
          const metadata = (row.metadata ?? {}) as Record<string, unknown>
          const babNumber = metadata["babNumber"] !== undefined ? String(metadata["babNumber"]) : null
          if (babSet !== null && babNumber !== null && !babSet.has(babNumber)) continue
          if (isTeacherPdf) {
            wordRanking.add(row.content)
            pdfChunks.push({ id: row.id, content: row.content, metadata })
            continue
          }
          const stored = row.embedding ?? []
          const embedding = stored.length > 0 ? stored : embedText(row.content)
          queryVectors.forEach((vector, index) => {
            const top = tops[index]
            if (top === undefined) return
            insertTopK(top, {
              id: row.id,
              content: row.content,
              metadata,
              score: cosineSimilarity(vector, embedding)
            }, topK)
          })
        }
        scanned += rows.length
        const last = rows[rows.length - 1]
        if (last === undefined || rows.length < requested) break
        after = Number(last.rowid)
        if (scanned >= MAX_SCANNED_CHUNKS) capped = true
      }
    }
    if (isTeacherPdf) {
      wordRanking.scores().forEach((scores, query) => {
        const top = tops[query]
        if (top === undefined) return
        pdfChunks.forEach((chunk, index) => insertTopK(top, { ...chunk, score: scores[index] ?? 0 }, topK))
      })
    }
    return { perQuery: tops, scanned, capped }
  })
}
