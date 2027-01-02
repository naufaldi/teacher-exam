const EMBED_DIMS = 384

export function embedText(text: string, dims = EMBED_DIMS): ReadonlyArray<number> {
  const vec = new Array<number>(dims).fill(0)
  const tokens = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token.length > 1)
  for (const token of tokens) {
    let hash = 0
    for (let i = 0; i < token.length; i++) {
      hash = (hash * 31 + token.charCodeAt(i)) % dims
    }
    vec[hash] = (vec[hash] ?? 0) + 1
  }
  const norm = Math.sqrt(vec.reduce((sum, value) => sum + value * value, 0)) || 1
  return vec.map((value) => value / norm)
}
