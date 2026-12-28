import { PDFDocument } from "pdf-lib"
import type { getDocumentProxy as openPdf } from "unpdf"
import { PDF_PAGE_CAP } from "./pdf-limits"

type PDFDocumentProxy = Awaited<ReturnType<typeof openPdf>>

const MIN_PAGE_LETTERS = 20
const MAX_UNUSED_FONTS = 4
const MAX_REPARSED_FONTS = 40

export interface PdfPageText {
  readonly page: number
  readonly text: string
}

export type PdfExtractResult =
  | {
    readonly _tag: "ok"
    readonly text: string
    readonly pageCount: number
    readonly pages: ReadonlyArray<PdfPageText>
  }
  | { readonly _tag: "too_many_pages"; readonly pageCount: number }
  | { readonly _tag: "scanned"; readonly pageCount: number }

const ENCRYPT_KEY = Buffer.from("/Encrypt", "latin1")
const ENCRYPT_KEY_DELIMITERS = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x2f, 0x3c, 0xa0])

function pdfHasEncryptDictionary(bytes: Buffer): boolean {
  let at = bytes.indexOf(ENCRYPT_KEY)
  while (at !== -1) {
    const next = bytes[at + ENCRYPT_KEY.length]
    if (next !== undefined && ENCRYPT_KEY_DELIMITERS.has(next)) return true
    at = bytes.indexOf(ENCRYPT_KEY, at + 1)
  }
  return false
}

export async function readPdfPageCount(bytes: Buffer): Promise<number> {
  if (pdfHasEncryptDictionary(bytes)) {
    throw new Error("Encrypted PDF files are not supported")
  }
  try {
    const doc = await PDFDocument.load(bytes)
    if (doc.isEncrypted) {
      throw new Error("Encrypted PDF files are not supported")
    }
    return doc.getPageCount()
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    if (/encrypt/i.test(message)) {
      throw new Error("Encrypted PDF files are not supported", { cause })
    }
    return 1
  }
}

function letterCount(text: string): number {
  return text.match(/\p{L}/gu)?.length ?? 0
}

async function readPageTexts(pdf: PDFDocumentProxy): Promise<ReadonlyArray<string>> {
  const texts: Array<string> = []
  const seenFonts = new Set<string>()
  const heldFonts = new Set<string>()
  let reparsedFonts = 0
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number)
    const content = await page.getTextContent()
    texts.push(content.items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join(""))

    const pageFonts = Object.keys(content.styles)
    for (const font of pageFonts) {
      if (seenFonts.has(font) && !heldFonts.has(font)) reparsedFonts += 1
      seenFonts.add(font)
      heldFonts.add(font)
    }
    if (heldFonts.size - pageFonts.length >= MAX_UNUSED_FONTS && reparsedFonts <= MAX_REPARSED_FONTS) {
      await pdf.cleanup()
      heldFonts.clear()
    }
  }
  return texts
}

export async function extractPdfText(bytes: Buffer): Promise<PdfExtractResult> {
  const pageCount = await readPdfPageCount(bytes)
  if (pageCount > PDF_PAGE_CAP) {
    return { _tag: "too_many_pages", pageCount }
  }

  try {
    const { getDocumentProxy } = await import("unpdf")
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const rawPages = await readPageTexts(pdf).finally(() => pdf.loadingTask.destroy().catch(() => undefined))
    const pages = rawPages.flatMap((raw, index) => {
      const text = raw.trim()
      if (letterCount(text) < MIN_PAGE_LETTERS) return []
      return [{ page: index + 1, text }]
    })
    if (pages.length === 0) {
      return { _tag: "scanned", pageCount }
    }
    return {
      _tag: "ok",
      pageCount,
      pages,
      text: pages.map((page) => page.text).join("\n\n")
    }
  } catch {
    return { _tag: "scanned", pageCount }
  }
}
