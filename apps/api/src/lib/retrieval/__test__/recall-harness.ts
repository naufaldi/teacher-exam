import { Effect } from "effect"
import type { TestApp } from "../../../__test__/sqlite-test-app"
import { CurriculumServiceLive } from "../../../api/services/curriculum-service"
import { indexMarkdownBabs } from "../../../curriculum/bab-index"
import { chunkPdfPages, type TextChunk } from "../chunk-text"
import { buildBabChunkRows } from "../index-corpus"
import { resolveRetrievalContext } from "../retrieval-service"
import { searchTerms } from "../select-chunks"
import { makeWordRanking } from "../word-ranking"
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
export async function measureRecall(app: TestApp): Promise<Array<Measurement>> {
  const insert = app.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,'teacher_pdf',?,?)"
  )
  const pdfQueries = [...PDF_QUERIES, ...MODULE_QUERIES]
  const chunks = new Map<string, ReadonlyArray<TextChunk>>()
  const pdfPages = new Map([...new Set(pdfQueries.map((query) => query.doc))].map((doc) => {
    const pages = doc === MODULE_DOC ? moduleAsPdf() : bookAsPdf(doc)
    app.seed.pdfUpload({ id: doc })
    const cut = chunkPdfPages(pages)
    chunks.set(doc, cut)
    cut.forEach((chunk, index) => insert.run(`${doc}-${index}`, doc, chunk.content, JSON.stringify(chunk.metadata)))
    return [doc, pages.map((page) => ({ page: page.page, text: normalize(page.text) }))]
  }))
  for (const doc of new Set(CORPUS_QUERIES.map((query) => query.doc))) {
    const { grade, subject } = bookOf(doc)
    chunks.set(doc, indexMarkdownBabs(readBook(doc)).flatMap((bab) => buildBabChunkRows(subject, grade, bab)))
  }

  const tops = new Map<LabelledQuery, ReadonlyArray<TextChunk>>()
  for (const [doc, candidates] of chunks) {
    const group = [...CORPUS_QUERIES, ...pdfQueries].filter((query) => query.doc === doc)
    const ranking = makeWordRanking(
      group.map((query) => searchTerms(query.topics.filter((topic) => !/^Bab \d/.test(topic)).join(" ")))
    )
    for (const chunk of candidates) ranking.add(chunk.content)
    ranking.scores().forEach((scores, index) => {
      const order = candidates.map((_, i) => i).sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0))
      tops.set(group[index]!, order.slice(0, K).map((i) => candidates[i]!))
    })
  }
  const resolve = (input: Parameters<typeof resolveRetrievalContext>[0]) =>
    app.run(
      resolveRetrievalContext({ ...input, questionCount: QUESTIONS }).pipe(Effect.provide(CurriculumServiceLive))
    )

  const measure = async (
    source: Measurement["source"],
    query: LabelledQuery,
    input: Parameters<typeof resolveRetrievalContext>[0],
    score: (text: string, top?: ReadonlyArray<TextChunk>) => number
  ): Promise<Measurement> => {
    const { curriculumText: context, summary } = await resolve(input)
    return {
      source,
      kind: query.kind,
      query: query.topics.join(" | "),
      recallAtK: score("", tops.get(query) ?? []),
      contextRecall: score(context),
      chars: context.length,
      lowRelevance: summary.status === "low_relevance"
    }
  }

  const results: Array<Measurement> = []
  for (const query of CORPUS_QUERIES) {
    const input = { userId: "teacher", sourceMode: "default", ...bookOf(query.doc), topics: query.topics } as const
    results.push(
      await measure("corpus", query, input, (context, top) => {
        const text = normalize(top ? top.map((chunk) => chunk.content).join("\n") : context)
        return share(query.targets.map((target) => found(target, text)))
      })
    )
  }
  for (const query of pdfQueries) {
    const pages = pdfPages.get(query.doc) ?? []
    const expected = query.targets.map((target) => pages.filter((page) => found(target, page.text)).map((p) => p.page))
    const input = {
      userId: "teacher",
      sourceMode: "pdf_guru",
      subject: "",
      grade: 5,
      topics: query.topics,
      freeTopic: query.topics.length === 1 ? query.topics[0] : undefined,
      pdfUploadId: query.doc
    } as const
    results.push(
      await measure("pdf", query, input, (context, top) => {
        const got = top
          ? top.map((chunk) => Number(chunk.metadata["page"]))
          : [...context.matchAll(/\[hal\. (\d+)\]/g)].map((match) => Number(match[1]))
        return share(expected.map((want) => want.some((page) => got.includes(page))))
      })
    )
  }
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
      const cells = [s.queries, s.recallAtK.toFixed(3), s.contextRecall.toFixed(3), s.chars, s.lowRelevance.toFixed(3)]
      rows.push([source, kind, ...cells].join(" | "))
    }
  }
  return rows.join("\n")
}
