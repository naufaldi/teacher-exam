import { indonesianRoots } from "./indonesian-roots"

const TERM_SATURATION = 1.2
const LENGTH_WEIGHT = 0.75

export interface WordRanking {
  readonly add: (text: string) => void
  /** BM25 score per query, then per text in the order the texts were added. */
  readonly scores: () => ReadonlyArray<ReadonlyArray<number>>
  /** Share (0..1) of each query's term weight found in each text, in the same order as `scores`. */
  readonly coverage: () => ReadonlyArray<ReadonlyArray<number>>
  /** Number of distinct terms of each query found in each text, in the same order as `scores`. */
  readonly overlap: () => ReadonlyArray<ReadonlyArray<number>>
}

const STOPWORDS = new Set(
  ("yang dan di ke dari pada untuk dengan dalam atau ini itu adalah ialah yaitu yakni sebagai oleh akan juga " +
    "serta secara tentang mengenai terhadap bagi antara para suatu sebuah ada apa apakah bagaimana mengapa " +
    "kenapa siapa kapan mana berapa tersebut dapat bisa telah sudah saat ketika karena agar supaya bahwa " +
    "jika kalau maka lebih sangat tidak bukan kita kami saya aku kamu mereka dia ia nya " +
    "materi topik soal pembahasan jelaskan sebutkan " +
    "the and of to in on for with is are was what how why about").split(" ")
)

/** Words of a text, lower-cased, without function words. */
export function contentWords(text: string): ReadonlyArray<string> {
  return tokenize(text).filter((token) => !STOPWORDS.has(token))
}

export function tokenize(text: string): ReadonlyArray<string> {
  return text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []
}

export function makeWordRanking(queries: ReadonlyArray<string>): WordRanking {
  const termIds = new Map<string, number>()
  const termsByRoot = new Map<string, Array<number>>()
  const queryTerms = queries.map((query) => {
    const ids = tokenize(query).map((token) => {
      const roots = indonesianRoots(token)
      const key = roots.join("|")
      const known = termIds.get(key)
      if (known !== undefined) return known
      const id = termIds.size
      termIds.set(key, id)
      for (const root of roots) termsByRoot.set(root, [...(termsByRoot.get(root) ?? []), id])
      return id
    })
    return new Set(ids)
  })
  const termsByToken = new Map<string, ReadonlyArray<number>>()
  const textsWithTerm = new Array<number>(termIds.size).fill(0)
  const texts: Array<
    { readonly frequencies: ReadonlyArray<readonly [term: number, count: number]>; readonly length: number }
  > = []
  let totalLength = 0

  function matchingTerms(token: string): ReadonlyArray<number> {
    const cached = termsByToken.get(token)
    if (cached !== undefined) return cached
    const terms = [...new Set(indonesianRoots(token).flatMap((root) => termsByRoot.get(root) ?? []))]
    termsByToken.set(token, terms)
    return terms
  }

  function inverseFrequency(term: number): number {
    const matching = textsWithTerm[term] ?? 0
    return Math.log(1 + (texts.length - matching + 0.5) / (matching + 0.5))
  }

  return {
    add: (text) => {
      const tokens = tokenize(text)
      const counts = new Map<number, number>()
      for (const token of tokens) {
        for (const term of matchingTerms(token)) counts.set(term, (counts.get(term) ?? 0) + 1)
      }
      for (const term of counts.keys()) textsWithTerm[term] = (textsWithTerm[term] ?? 0) + 1
      // Fixed term order, so texts with equal counts add up to exactly equal scores.
      const frequencies = [...counts].sort(([a], [b]) => a - b)
      texts.push({ frequencies, length: tokens.length })
      totalLength += tokens.length
    },
    scores: () => {
      const averageLength = totalLength / texts.length || 1
      const weights = textsWithTerm.map((_, term) => inverseFrequency(term))
      return queryTerms.map((terms) =>
        texts.map(({ frequencies, length }) => {
          const lengthFactor = TERM_SATURATION * (1 - LENGTH_WEIGHT + LENGTH_WEIGHT * (length / averageLength))
          return frequencies.reduce((sum, [term, count]) =>
            terms.has(term)
              ? sum + (weights[term] ?? 0) * count * (TERM_SATURATION + 1) / (count + lengthFactor)
              : sum, 0)
        })
      )
    },
    coverage: () => {
      const weights = textsWithTerm.map((_, term) => inverseFrequency(term))
      return queryTerms.map((terms) => {
        let total = 0
        for (const term of terms) total += weights[term] ?? 0
        return texts.map(({ frequencies }) =>
          total === 0
            ? 0
            : frequencies.reduce((sum, [term]) => terms.has(term) ? sum + (weights[term] ?? 0) : sum, 0) / total
        )
      })
    },
    overlap: () =>
      queryTerms.map((terms) => texts.map(({ frequencies }) => frequencies.filter(([term]) => terms.has(term)).length))
  }
}
