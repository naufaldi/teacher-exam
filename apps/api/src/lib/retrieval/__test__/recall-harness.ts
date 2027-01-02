import { Effect, Layer } from "effect"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { CurriculumServiceLive } from "../../../api/services/curriculum-service"
import { chunkPdfPages } from "../chunk-text"
import { buildCorpusChunkRows } from "../index-corpus"
import { resolveRetrievalContext } from "../retrieval-service"
import { type ChunkFilters, rankDocumentChunks, type RetrievalChunk } from "../search-chunks"
import {
  bookAsPdf,
  CORPUS_QUERIES,
  type LabelledQuery,
  MODULE_DOC,
  MODULE_QUERIES,
  moduleAsPdf,
  normalize,
  PDF_QUERIES,
  type QueryKind,
  readBook,
  type Target
} from "./recall-set"

export const K = 5
export const QUESTIONS = 20

export interface Measurement {
  readonly source: "corpus" | "pdf"
  readonly kind: QueryKind
  readonly query: string
  readonly recallAtK: number
  readonly contextRecall: number
  readonly chars: number
  readonly lowRelevance: boolean
}

const found = (target: Target, text: string) => target.anchors.some((anchor) => text.includes(normalize(anchor)))
const share = (hits: ReadonlyArray<boolean>) => hits.filter(Boolean).length / hits.length

function bookOf(doc: string) {
  const [subject = "", grade = ""] = doc.split("-kelas-")
  return { subject: subject.replace(/-/g, "_"), grade: Number(grade) }
}

/** Runs every labelled query through the ranker and through the full retrieval path. */
export async function measureRecall(): Promise<Array<Measurement>> {
  const fixture = makeSqliteD1Fixture()
  const layer = Layer.merge(fixture.layer, CurriculumServiceLive)
  const insert = fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,'teacher_pdf',?,?)"
  )
  const pdfQueries = [...PDF_QUERIES, ...MODULE_QUERIES]
  const pdfPages = new Map([...new Set(pdfQueries.map((query) => query.doc))].map((doc) => {
    const pages = doc === MODULE_DOC ? moduleAsPdf() : bookAsPdf(doc)
    fixture.store.prepare(
      "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES (?,'teacher','m.pdf',1,?,'ready')"
    ).run(doc, doc)
    chunkPdfPages(pages).forEach((chunk, index) =>
      insert.run(`${doc}-${index}`, doc, chunk.content, JSON.stringify(chunk.metadata))
    )
    return [doc, pages.map((page) => ({ page: page.page, text: normalize(page.text) }))]
  }))

  const insertCorpus = fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,'corpus',?,?)"
  )
  for (const doc of new Set(CORPUS_QUERIES.map((query) => query.doc))) {
    const { grade, subject } = bookOf(doc)
    fixture.store.transaction(() =>
      buildCorpusChunkRows(subject, grade, readBook(doc)).forEach((row, index) =>
        insertCorpus.run(`${doc}-${index}`, row.docId, row.content, JSON.stringify(row.metadata))
      )
    )()
  }

  const tops = new Map<LabelledQuery, ReadonlyArray<RetrievalChunk>>()
  const rankAll = async (queries: ReadonlyArray<LabelledQuery>, filtersFor: (doc: string) => ChunkFilters) => {
    for (const doc of new Set(queries.map((query) => query.doc))) {
      const group = queries.filter((query) => query.doc === doc)
      const joined = group.map((query) => query.topics.filter((topic) => !/^Bab \d/.test(topic)).join(" "))
      const ranked = await Effect.runPromise(
        rankDocumentChunks(filtersFor(doc), joined, K).pipe(Effect.provide(layer))
      )
      group.forEach((query, index) => tops.set(query, ranked.perQuery[index] ?? []))
    }
  }
  await rankAll(CORPUS_QUERIES, (doc) => {
    const { grade, subject } = bookOf(doc)
    return { source: "corpus", docIds: [`corpus:${subject}:${grade}`] }
  })
  await rankAll(pdfQueries, (doc) => ({ source: "teacher_pdf", docIds: [doc], ownerUserId: "teacher" }))
  const resolve = (input: Parameters<typeof resolveRetrievalContext>[0]) =>
    Effect.runPromise(resolveRetrievalContext({ ...input, questionCount: QUESTIONS }).pipe(Effect.provide(layer)))

  const results: Array<Measurement> = []
  for (const query of CORPUS_QUERIES) {
    const book = bookOf(query.doc)
    const { curriculumText: context, summary } = await resolve({
      userId: "teacher",
      sourceMode: "default",
      ...book,
      topics: query.topics
    })
    const top = normalize((tops.get(query) ?? []).map((chunk) => chunk.content).join("\n"))
    results.push({
      source: "corpus",
      kind: query.kind,
      query: query.topics.join(" | "),
      recallAtK: share(query.targets.map((target) => found(target, top))),
      contextRecall: share(query.targets.map((target) => found(target, normalize(context)))),
      chars: context.length,
      lowRelevance: summary.status === "low_relevance"
    })
  }
  for (const query of pdfQueries) {
    const pages = pdfPages.get(query.doc) ?? []
    const expected = query.targets.map((target) => pages.filter((page) => found(target, page.text)).map((p) => p.page))
    const recall = (got: ReadonlyArray<number>) =>
      share(expected.map((want) => want.some((page) => got.includes(page))))
    const top = tops.get(query) ?? []
    const { curriculumText: context, summary } = await resolve({
      userId: "teacher",
      sourceMode: "pdf_guru",
      subject: "",
      grade: 5,
      topics: query.topics,
      freeTopic: query.topics.length === 1 ? query.topics[0] : undefined,
      pdfUploadId: query.doc
    })
    results.push({
      source: "pdf",
      kind: query.kind,
      query: query.topics.join(" | "),
      recallAtK: recall(top.map((chunk) => Number(chunk.metadata["page"]))),
      contextRecall: recall([...context.matchAll(/\[hal\. (\d+)\]/g)].map((match) => Number(match[1]))),
      chars: context.length,
      lowRelevance: summary.status === "low_relevance"
    })
  }
  fixture.close()
  return results
}

export function summarize(results: ReadonlyArray<Measurement>) {
  const mean = (pick: (row: Measurement) => number) => results.reduce((sum, row) => sum + pick(row), 0) / results.length
  return {
    queries: results.length,
    recallAtK: mean((row) => row.recallAtK),
    contextRecall: mean((row) => row.contextRecall),
    chars: Math.round(mean((row) => row.chars)),
    lowRelevance: mean((row) => row.lowRelevance ? 1 : 0)
  }
}

export function report(results: ReadonlyArray<Measurement>): string {
  const rows = [
    ["source", "kind", "queries", `recall@${K}`, "context recall", "avg chars", "low relevance"].join(" | ")
  ]
  for (const source of ["corpus", "pdf", "all"]) {
    for (const kind of ["direct", "paraphrase", "reworded", "multi", "mixed", "all"]) {
      const group = results.filter((row) =>
        (source === "all" || row.source === source) && (kind === "all" || row.kind === kind)
      )
      if (group.length === 0) continue
      const s = summarize(group)
      rows.push(
        [
          source,
          kind,
          s.queries,
          s.recallAtK.toFixed(3),
          s.contextRecall.toFixed(3),
          s.chars,
          s.lowRelevance.toFixed(3)
        ].join(" | ")
      )
    }
  }
  return rows.join("\n")
}
