import type { SqlClient } from "@effect/sql/SqlClient"
import { documentChunks } from "@teacher-exam/db"
import type { CurriculumSourceManifestItem, ExamSubject } from "@teacher-exam/shared"
import { and, eq, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../../api/errors/http.js"
import { runDb } from "../../api/lib/db-effect.js"
import { batches, writeBatch } from "../../api/lib/write-batch"
import { DbClient } from "../../api/services/db.js"
import { babsToRewrite, type IndexedBab, indexMarkdownBabs, removedBabNumbers } from "../../curriculum/bab-index.js"
import { formatBabLabel } from "../../curriculum/parse-bab.js"
import { chunkText } from "./chunk-text.js"
import { embedText } from "./embed.js"

export interface CorpusChunkInsertRow {
  readonly docId: string
  readonly source: "corpus"
  readonly content: string
  readonly metadata: Record<string, unknown>
  readonly embedding: ReadonlyArray<number>
}

export interface CorpusIndexTarget {
  readonly subjectKey: ExamSubject
  readonly grade: number
}

export interface CorpusIndexResult {
  readonly indexed: boolean
  readonly chunkCount: number
}

export function corpusDocId(subject: string, grade: number): string {
  return `corpus:${subject}:${grade}`
}

function sectionForBab(bab: IndexedBab): string {
  if (bab.bab === 0) return bab.body
  return `## ${formatBabLabel(bab.bab, bab.title)}\n${bab.body}`
}

export function buildBabChunkRows(
  subject: string,
  grade: number,
  bab: IndexedBab
): ReadonlyArray<CorpusChunkInsertRow> {
  const docId = corpusDocId(subject, grade)
  const babHint = bab.bab === 0 ? "Pembuka" : formatBabLabel(bab.bab, bab.title)
  const chunks = chunkText(sectionForBab(bab), {
    subject,
    grade,
    babHint,
    babNumber: String(bab.bab),
    contentHash: bab.contentHash
  })
  return chunks.map((chunk) => ({
    docId,
    source: "corpus" as const,
    content: chunk.content,
    metadata: chunk.metadata,
    embedding: [...embedText(chunk.content)]
  }))
}

export function buildCorpusChunkRows(
  subject: string,
  grade: number,
  markdown: string
): ReadonlyArray<CorpusChunkInsertRow> {
  return indexMarkdownBabs(markdown).flatMap((bab) => buildBabChunkRows(subject, grade, bab))
}

export function listReadyCorpusTargets(
  manifest: ReadonlyArray<CurriculumSourceManifestItem>
): ReadonlyArray<CorpusIndexTarget> {
  return manifest
    .filter((entry): entry is CurriculumSourceManifestItem & { subjectKey: ExamSubject } =>
      entry.status === "ready" && entry.sourceType === "sibi_pdf"
    )
    .map((entry) => ({
      subjectKey: entry.subjectKey,
      grade: entry.grade
    }))
}

function storedChunks(rows: ReadonlyArray<{ metadata: Record<string, unknown> | null }>) {
  return rows.map((row) => {
    const metadata = row.metadata ?? {}
    const babNumber = metadata["babNumber"]
    const contentHash = metadata["contentHash"]
    return {
      babNumber: typeof babNumber === "string" || typeof babNumber === "number" ? String(babNumber) : "",
      contentHash: typeof contentHash === "string" ? contentHash : ""
    }
  })
}

export function indexCorpusSubjectGrade(
  subject: ExamSubject,
  grade: number,
  markdown: string
): Effect.Effect<CorpusIndexResult, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const docId = corpusDocId(subject, grade)
    const document = and(eq(documentChunks.docId, docId), eq(documentChunks.source, "corpus"))
    const existing = yield* runDb(
      db.select({ metadata: documentChunks.metadata }).from(documentChunks).where(document)
    )
    const stored = storedChunks(existing)
    const legacy = stored.length > 0 && stored.some((row) => row.contentHash === "")
    const rewrite = legacy ? indexMarkdownBabs(markdown) : babsToRewrite(stored, markdown)
    const removed = legacy ? [] : removedBabNumbers(stored, markdown)
    if (rewrite.length === 0 && removed.length === 0) {
      return { indexed: false, chunkCount: 0 }
    }

    const staleBabNumbers = [
      ...rewrite.map((bab) => String(bab.bab)),
      ...removed.map((bab) => String(bab))
    ]
    const staleChapter = sql`cast(json_extract(${documentChunks.metadata}, '$.babNumber') as text)
      in (select value from json_each(${JSON.stringify(staleBabNumbers)}))`
    const rows = rewrite.flatMap((bab) => buildBabChunkRows(subject, grade, bab))
    yield* writeBatch([
      db.delete(documentChunks).where(legacy ? document : and(document, staleChapter)),
      ...batches(db, rows, 6).map((batch) =>
        db.insert(documentChunks).values(batch.map((row) => ({ ...row, embedding: [...row.embedding] })))
      )
    ])
    return { indexed: true, chunkCount: rows.length }
  })
}
