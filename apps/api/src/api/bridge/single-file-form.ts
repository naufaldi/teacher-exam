import type { ReceivedPdf } from "../../lib/pdf-upload-service"

const CLOSING_PREFIX = "\r\n--"
const HEADER_END = "\r\n\r\n"
const MAX_PART_HEADER_BYTES = 8 * 1024
const BROWSER_BOUNDARY = /^multipart\/form-data; ?boundary=([\w'-]{27,70})$/
const BROWSER_FILE_PART =
  /^\r\nContent-Disposition: form-data; name="file"; filename="([^"\\\p{Cc}\uFEFF]+)"\r\nContent-Type: ([a-z0-9.+-]+\/[a-z0-9.+-]+)$/u
const ESCAPED_IN_FILENAME = /%(?:22|0a|0d)/i

/**
 * The multipart boundary when the header is written the way browsers write it, otherwise null. Node rejects
 * boundaries shorter than 27 characters and workerd accepts them, so those are left to the native parser.
 */
export function formBoundary(contentType: string | null): string | null {
  return BROWSER_BOUNDARY.exec(contentType ?? "")?.[1] ?? null
}

function decodeUtf8(bytes: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * Reads the exact body browsers send for a form whose only field is `file`, returning the file content as a
 * view of `body` instead of the copies `formData()` makes. Returns null for any other body, so the caller can
 * use the native parser. That includes bodies Node and workerd read differently: some filenames, and content
 * that contains the boundary anywhere before the closing line.
 */
export function readSingleFileForm(body: Buffer, boundary: string): ReceivedPdf | null {
  const opening = `--${boundary}`
  if (body.toString("latin1", 0, opening.length) !== opening) return null

  const headerEnd = body.subarray(0, MAX_PART_HEADER_BYTES).indexOf(HEADER_END)
  if (headerEnd === -1) return null
  const header = decodeUtf8(body.subarray(opening.length, headerEnd))
  const [, name, type] = BROWSER_FILE_PART.exec(header ?? "") ?? []
  if (name === undefined || type === undefined || ESCAPED_IN_FILENAME.test(name)) return null

  const contentStart = headerEnd + HEADER_END.length
  const nextBoundary = body.indexOf(boundary, opening.length, "latin1")
  const contentEnd = nextBoundary - CLOSING_PREFIX.length
  if (contentEnd < contentStart || body.toString("latin1", contentEnd, nextBoundary) !== CLOSING_PREFIX) return null
  const ending = body.subarray(nextBoundary + boundary.length)
  if (ending.length > 4 || !["--", "--\r\n"].includes(ending.toString("latin1"))) return null

  return { name, type, content: body.subarray(contentStart, contentEnd) }
}
