export interface TextChunk {
  readonly content: string
  readonly metadata: Record<string, unknown>
}

const DEFAULT_CHUNK_SIZE = 1500
const DEFAULT_OVERLAP = 200

const PARAGRAPH_BREAK = /\n[ \t]*\n\s*|\n(?=#{1,6} )/g
const INNER_BREAKS = [/(?<=[.!?:])[ \t]*\n\s*/g, /(?<=[.!?])\s+/g, /\n\s*/g, /\s+/g]

function lastBreak(text: string, pattern: RegExp, from: number): number {
  let found = -1
  for (const match of text.matchAll(pattern)) {
    const end = match.index + match[0].length
    if (end >= from) found = end
  }
  return found
}

/** Splits text into chunks of at most `chunkSize`, preferring paragraph, sentence, line and word breaks. */
export function chunkText(
  text: string,
  metadata: Record<string, unknown> = {},
  chunkSize = DEFAULT_CHUNK_SIZE,
  overlap = DEFAULT_OVERLAP
): ReadonlyArray<TextChunk> {
  const normalized = text.replace(/\r\n/g, "\n").trim()
  if (normalized.length === 0) return []

  const chunks: Array<TextChunk> = []
  let start = 0
  while (start < normalized.length) {
    let end = Math.min(start + chunkSize, normalized.length)
    let next = Math.max(start + 1, end - overlap)
    if (end < normalized.length) {
      const window = normalized.slice(start, end)
      const paragraph = lastBreak(window, PARAGRAPH_BREAK, chunkSize / 2)
      if (paragraph > 0) {
        end = next = start + paragraph
      } else {
        for (const pattern of INNER_BREAKS) {
          const cut = lastBreak(window, pattern, chunkSize / 2)
          if (cut < 0) continue
          end = start + cut
          const rest = window.slice(Math.max(1, cut - overlap), cut)
          const resume = /\n\s*/.exec(rest) ?? /\s+/.exec(rest)
          next = resume === null ? end : end - rest.length + resume.index + resume[0].length
          break
        }
      }
    }
    const slice = normalized.slice(start, end).trim()
    if (slice.length > 0) {
      chunks.push({
        content: slice,
        metadata: { ...metadata, chunkIndex: chunks.length }
      })
    }
    if (end >= normalized.length) break
    start = next
  }
  return chunks
}

export function chunkPdfPages(
  pages: ReadonlyArray<{ readonly page: number; readonly text: string }>
): ReadonlyArray<TextChunk> {
  const chunks: Array<TextChunk> = []
  for (const page of pages) {
    for (const piece of chunkText(page.text, { page: page.page })) {
      chunks.push(piece)
    }
  }
  return chunks
}
