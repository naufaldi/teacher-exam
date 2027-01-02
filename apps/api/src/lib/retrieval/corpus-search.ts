import { formatBabLabel, parseBabBlocks, parseChosenBabNumbers } from "../../curriculum/parse-bab"
import { chunkText } from "./chunk-text"
import { chunkBudget, rankTopics, selectChunks, splitTopics } from "./select-chunks"

const MIN_MIXED_BUDGET = 3

export interface CorpusSearchResult {
  readonly material: string
  readonly chunks: number
  readonly matchedChunks: number
  /** Per entry of `corpusTopics`, whether the textbook covers it. */
  readonly relevance: ReadonlyArray<boolean>
  readonly steps: ReadonlyArray<string>
}

interface Chapter {
  readonly bab: number
  readonly heading: string
  readonly body: string
}

function chaptersOf(markdown: string): ReadonlyArray<Chapter> {
  const chapters = new Map<number, Chapter>()
  for (const block of parseBabBlocks(markdown)) {
    if (chapters.has(block.num)) continue
    chapters.set(block.num, {
      bab: block.num,
      heading: `## ${formatBabLabel(block.num, block.title)}\n`,
      body: block.body
    })
  }
  return chapters.size > 0 ? [...chapters.values()] : [{ bab: 0, heading: "", body: markdown }]
}

const isBab = (topic: string) => parseChosenBabNumbers([topic]).length > 0

/** Chapter topics first, then custom topics split into their parts. */
export function corpusTopics(topics: ReadonlyArray<string>): ReadonlyArray<string> {
  return [...topics.filter((topic) => isBab(topic)), ...splitTopics(topics.filter((topic) => !isBab(topic)))]
}

/**
 * Builds textbook context in memory. Chosen chapters are kept whole and custom topics add the best BM25
 * passages from other chapters. With custom topics only, the passages and their neighbours are sent,
 * or the whole book when no topic is covered.
 */
export function searchCorpus(
  markdown: string,
  topics: ReadonlyArray<string>,
  questionCount?: number
): CorpusSearchResult {
  const chosen = parseChosenBabNumbers(topics)
  const babTopics = topics.filter((topic) => isBab(topic)).map(() => true)
  const custom = splitTopics(topics.filter((topic) => !isBab(topic)))
  const chapters = chaptersOf(markdown)
  const wholeChunks = chapters.filter((bab) => chosen.includes(bab.bab))
    .reduce((sum, bab) => sum + chunkText(bab.body).length, 0)
  const steps = chosen.length > 0 ? ["bab"] : []

  if (custom.length === 0) {
    return {
      material: chosen.length === 0 ? markdown : chosen.flatMap((number) => {
        const bab = chapters.find((chapter) => chapter.bab === number)
        return bab === undefined ? [] : [bab.heading + bab.body]
      }).join("\n\n"),
      chunks: chosen.length > 0 ? wholeChunks : chunkText(markdown).length,
      matchedChunks: wholeChunks,
      relevance: babTopics,
      steps
    }
  }

  const passages = chapters.flatMap((bab) => chunkText(bab.body).map((chunk) => ({ bab, content: chunk.content })))
  const rankings = rankTopics(passages.map((passage) => passage.content), custom)
  const relevance = [...babTopics, ...rankings.map((ranking) => ranking.relevant)]
  const budget = chunkBudget(questionCount)

  if (chosen.length === 0 && !rankings.some((ranking) => ranking.relevant)) {
    return {
      material: markdown,
      chunks: passages.length,
      matchedChunks: 0,
      relevance,
      steps: ["bm25", "full-corpus"]
    }
  }

  const selection = chosen.length > 0
    ? selectChunks(
      rankings.filter((ranking) => ranking.relevant),
      passages.flatMap((passage, index) => chosen.includes(passage.bab.bab) ? [] : [index]),
      Math.max(MIN_MIXED_BUDGET, Math.ceil(budget * custom.length / (custom.length + chosen.length))),
      false
    )
    : selectChunks(rankings, passages.map((_, index) => index), budget, true)

  const sections = chapters.flatMap((bab) => {
    if (chosen.includes(bab.bab)) return [bab.heading + bab.body]
    const picked = selection.indexes.flatMap((index) => {
      const passage = passages[index]!
      return passage.bab === bab ? [passage.content] : []
    })
    return picked.length > 0 ? [bab.heading + picked.join("\n\n")] : []
  })
  return {
    material: chosen.length === 0 && selection.indexes.length === passages.length ? markdown : sections.join("\n\n"),
    chunks: wholeChunks + selection.indexes.length,
    matchedChunks: wholeChunks + selection.matched,
    relevance,
    steps: [...steps, ...selection.steps]
  }
}
