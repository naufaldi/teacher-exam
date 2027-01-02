import { contentWords, makeWordRanking, tokenize } from "./word-ranking"

const DEFAULT_BUDGET = 15
const MIN_BUDGET = 8
const MAX_BUDGET = 25
const MAX_TOPICS = 8
const MIN_COVERAGE = 0.3
const MIN_RELATIVE_SCORE = 0.2
const TOPIC_FILLER = new Set(
  ("pengertian definisi konsep proses fungsi cara macam jenis contoh rangkuman ringkasan latihan ulangan ujian " +
    "harian asesmen penilaian sumatif formatif pts pas sas sts semester bab semua seluruh").split(" ")
)

export interface TopicRanking {
  /** Indexes of matching chunks, best first. */
  readonly matches: ReadonlyArray<number>
  readonly relevant: boolean
}

export interface ChunkSelection {
  /** Chosen chunk indexes in document order. */
  readonly indexes: ReadonlyArray<number>
  readonly matched: number
  readonly steps: ReadonlyArray<string>
}

/** Number of chunks to retrieve for a sheet of `questionCount` questions. */
export function chunkBudget(questionCount?: number): number {
  if (questionCount === undefined) return DEFAULT_BUDGET
  return Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, 5 + Math.ceil(questionCount / 2)))
}

/** Splits free-text topics on new lines, semicolons and commas, dropping duplicates. */
export function splitTopics(topics: ReadonlyArray<string>): ReadonlyArray<string> {
  const unique = new Map<string, string>()
  for (const topic of topics) {
    for (const part of topic.split(/[\n;]+|,(?!\d)|(?<!\d),/)) {
      const clean = part.trim()
      if (clean !== "" && !unique.has(clean.toLowerCase())) unique.set(clean.toLowerCase(), clean)
    }
  }
  const all = [...unique.values()]
  return all.length <= MAX_TOPICS ? all : [...all.slice(0, MAX_TOPICS - 1), all.slice(MAX_TOPICS - 1).join(" ")]
}

/**
 * The words of a topic worth searching for. Empty when the topic only names an assessment or asks for
 * everything, so that retrieval spreads over the document.
 */
export function searchTerms(topic: string): string {
  const text = topic.replace(/^\s*bab\s+\d+\s*[:.]?/i, "")
  const words = contentWords(text)
  if (words.length === 0) return tokenize(text).join(" ")
  const kept = words.filter((word) => !TOPIC_FILLER.has(word))
  return kept.length < words.length && !kept.some((word) => /\p{L}/u.test(word)) ? "" : kept.join(" ")
}

/** Ranks texts for each topic with BM25 and judges whether the best match covers enough of the topic. */
export function rankTopics(texts: ReadonlyArray<string>, topics: ReadonlyArray<string>): ReadonlyArray<TopicRanking> {
  const ranking = makeWordRanking(topics.map((topic) => searchTerms(topic)))
  for (const text of texts) ranking.add(text)
  const coverage = ranking.coverage()
  return ranking.scores().map((scores, topic) => {
    const ordered = scores.flatMap((score, index) => score > 0 ? [index] : [])
      .sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || a - b)
    const floor = (scores[ordered[0] ?? -1] ?? 0) * MIN_RELATIVE_SCORE
    const covered = coverage[topic] ?? []
    return {
      matches: ordered.filter((index) => (scores[index] ?? 0) >= floor),
      relevant: ordered.some((index) => (covered[index] ?? 0) >= MIN_COVERAGE)
    }
  })
}

/** Picks `count` of `candidates` at even intervals. */
function spread(candidates: ReadonlyArray<number>, count: number): ReadonlyArray<number> {
  if (count >= candidates.length) return candidates
  return Array.from({ length: count }, (_, i) => candidates[Math.floor((i + 0.5) * candidates.length / count)]!)
}

/**
 * Shares `budget` places evenly among topics, taking turns so unused places go to the others.
 * With `fill`, places left over go to neighbours of the matches, then to an even spread.
 */
export function selectChunks(
  rankings: ReadonlyArray<TopicRanking>,
  candidates: ReadonlyArray<number>,
  budget: number,
  fill: boolean
): ChunkSelection {
  const allowed = new Set(candidates)
  const queues = rankings.map((ranking) => ranking.matches.filter((index) => allowed.has(index)))
  const chosen = new Set<number>()
  const takeTurns = (lists: ReadonlyArray<ReadonlyArray<number>>) => {
    const longest = Math.max(0, ...lists.map((list) => list.length))
    for (let turn = 0; turn < longest && chosen.size < budget; turn++) {
      for (const list of lists) {
        const index = list[turn]
        if (index !== undefined && chosen.size < budget) chosen.add(index)
      }
    }
  }
  takeTurns(queues)
  const matched = chosen.size
  const steps = ["bm25"]
  if (rankings.length > 1) steps.push("per-topic")

  if (fill && matched > 0 && chosen.size < budget) {
    const around = queues.flat().filter((index, i, all) => all.indexOf(index) === i).map((index) => {
      const near: Array<number> = []
      for (let distance = 1; distance <= budget; distance++) {
        for (const next of [index + distance, index - distance]) if (allowed.has(next)) near.push(next)
      }
      return near
    })
    takeTurns(around)
    if (chosen.size > matched) steps.push("neighbours")
  }
  if (fill && chosen.size < budget && chosen.size < candidates.length) {
    for (const index of spread(candidates.filter((index) => !chosen.has(index)), budget - chosen.size)) {
      chosen.add(index)
    }
    steps.push("spread")
  }
  return {
    indexes: [...chosen].sort((a, b) => a - b),
    matched,
    steps
  }
}
