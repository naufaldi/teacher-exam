import { indonesianRoots } from "./indonesian-roots"

const TERM_SATURATION = 1.2
const LENGTH_WEIGHT = 0.75

export interface WordRanking {
  readonly add: (text: string) => void
  /** BM25 score per query, then per text in the order the texts were added. */
  readonly scores: () => ReadonlyArray<ReadonlyArray<number>>
}

function tokenize(text: string): ReadonlyArray<string> {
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
    return [...new Set(ids)]
  })
  const termCount = termIds.size
  // A root is always part of its word, apart from a restored first letter, so most words can skip the stemmer.
  const rootTails = [...new Set([...termsByRoot.keys()].map((root) => root.slice(1)))]
  const termsByToken = new Map<string, ReadonlyArray<number>>()
  const textsWithTerm = new Array<number>(termCount).fill(0)
  const texts: Array<{ readonly frequencies: ReadonlyArray<number>; readonly length: number }> = []
  let totalLength = 0

  function matchingTerms(token: string): ReadonlyArray<number> {
    const cached = termsByToken.get(token)
    if (cached !== undefined) return cached
    const terms = rootTails.some((tail) => token.includes(tail))
      ? [...new Set(indonesianRoots(token).flatMap((root) => termsByRoot.get(root) ?? []))]
      : []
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
      const frequencies = new Array<number>(termCount).fill(0)
      for (const token of tokens) {
        for (const term of matchingTerms(token)) frequencies[term] = (frequencies[term] ?? 0) + 1
      }
      frequencies.forEach((frequency, term) => {
        if (frequency > 0) textsWithTerm[term] = (textsWithTerm[term] ?? 0) + 1
      })
      texts.push({ frequencies, length: tokens.length })
      totalLength += tokens.length
    },
    scores: () => {
      const averageLength = totalLength / texts.length || 1
      const weights = textsWithTerm.map((_, term) => inverseFrequency(term))
      return queryTerms.map((terms) =>
        texts.map(({ frequencies, length }) => {
          const lengthFactor = TERM_SATURATION * (1 - LENGTH_WEIGHT + LENGTH_WEIGHT * (length / averageLength))
          return terms.reduce((sum, term) => {
            const frequency = frequencies[term] ?? 0
            return sum + (weights[term] ?? 0) * frequency * (TERM_SATURATION + 1) / (frequency + lengthFactor)
          }, 0)
        })
      )
    }
  }
}
