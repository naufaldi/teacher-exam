import type { Question } from "@teacher-exam/shared"
import { Match } from "effect"
import { chunkText } from "./retrieval/chunk-text"
import { contentWords, makeWordRanking } from "./retrieval/word-ranking"

export const TEACHER_PDF_SECTION = "--- Materi PDF Guru ---"

const PAGE_MARKER = /\[hal\. (\d+)\]/g
const MIN_SHARED_TERMS = 2
const MIN_COVERAGE = 0.3
const QUESTION_WORDS = new Set(
  ("berikut bawah merupakan disebut termasuk kecuali pernyataan benar salah tepat paling manakah perhatikan " +
    "bacalah berdasarkan gambar teks bacaan contoh fungsi tujuan alasan akibat dampak terjadi peristiwa proses " +
    "cara hal salah satu dua tiga semua setiap harus sedang").split(" ")
)

function pagesInMaterial(material: string): ReadonlySet<number> {
  const pages = new Set<number>()
  for (const match of material.matchAll(PAGE_MARKER)) {
    const page = Number(match[1])
    if (Number.isInteger(page) && page >= 1) pages.add(page)
  }
  return pages
}

function blocksInMaterial(material: string): Array<{ page: number; text: string }> {
  const parts = material.split(PAGE_MARKER)
  const blocks: Array<{ page: number; text: string }> = []
  for (let i = 1; i < parts.length; i += 2) {
    const page = Number(parts[i])
    const text = parts[i + 1] ?? ""
    if (Number.isInteger(page) && page >= 1) blocks.push({ page, text })
  }
  return blocks
}

export function formatChunkWithPage(content: string, metadata: Record<string, unknown>): string {
  const page = metadata["page"]
  if (typeof page === "number" && Number.isInteger(page) && page >= 1) {
    return `[hal. ${page}]\n${content}`
  }
  return content
}

/**
 * Keeps a model page found in the material. Otherwise cites the best-matching PDF page when it shares
 * enough terms with the question and, in combine mode, the textbook part does not match better.
 */
export function sourcePageFromMaterial(
  questionText: string,
  material: string,
  modelPage?: number
): number | undefined {
  const pages = pagesInMaterial(material)
  if (modelPage !== undefined && pages.has(modelPage)) return modelPage
  if (pages.size === 0) return undefined

  const split = material.indexOf(TEACHER_PDF_SECTION)
  const textbook = split < 0 ? [] : chunkText(material.slice(0, split)).map((chunk) => chunk.content)
  const blocks = blocksInMaterial(split < 0 ? material : material.slice(split))
  const terms = [
    ...new Set(contentWords(questionText).filter((word) => !QUESTION_WORDS.has(word) && /\p{L}/u.test(word)))
  ]
  if (terms.length === 0) return undefined

  const ranking = makeWordRanking([terms.join(" ")])
  for (const block of blocks) ranking.add(block.text)
  for (const text of textbook) ranking.add(text)
  const scores = ranking.scores()[0] ?? []

  let best = -1
  scores.forEach((score, index) => {
    if (score > (scores[best] ?? 0)) best = index
  })
  const block = blocks[best]
  if (block === undefined) return undefined
  const shared = ranking.overlap()[0]?.[best] ?? 0
  const coverage = ranking.coverage()[0]?.[best] ?? 0
  return shared >= MIN_SHARED_TERMS && coverage >= MIN_COVERAGE ? block.page : undefined
}

function supportingAnswer(question: Question): string {
  return Match.value(question).pipe(
    Match.tag("mcq_single", (q) => q.options[q.correct]),
    Match.tag("mcq_multi", (q) => q.correct.map((letter) => q.options[letter]).join(" ")),
    Match.tag("true_false", (q) => q.statements.filter((s) => s.answer).map((s) => s.text).join(" ")),
    Match.exhaustive
  )
}

/** Sets `sourcePage` from the question and its correct answer, removing any unsupported page. */
export function citeQuestionSourcePage(question: Question, material: string): Question {
  if (question.generationFailed === true) return question
  const { sourcePage, ...uncited } = question
  const page = sourcePageFromMaterial(`${question.text} ${supportingAnswer(question)}`, material, sourcePage)
  return page === undefined ? uncited : { ...question, sourcePage: page }
}
