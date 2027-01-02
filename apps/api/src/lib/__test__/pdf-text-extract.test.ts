import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib"
import type * as Unpdf from "unpdf"
import { beforeEach, expect, it, vi } from "vitest"
import { extractPdfText, readPdfPageCount } from "../pdf-text-extract"

const documents = vi.hoisted(() => ({
  opened: [] as Array<{ destroyed: boolean }>,
  pagesReading: 0,
  mostPagesReading: 0,
  cleanups: 0,
  failingPage: 0
}))

vi.mock("unpdf", async (importOriginal) => {
  const actual = await importOriginal<typeof Unpdf>()
  return {
    ...actual,
    getDocumentProxy: async (...args: Parameters<typeof actual.getDocumentProxy>) => {
      const pdf = await actual.getDocumentProxy(...args)
      documents.opened.push(pdf.loadingTask)
      const getPage = pdf.getPage.bind(pdf)
      pdf.getPage = async (number) => {
        const page = await getPage(number)
        const getTextContent = page.getTextContent.bind(page)
        page.getTextContent = async (options) => {
          documents.pagesReading += 1
          documents.mostPagesReading = Math.max(documents.mostPagesReading, documents.pagesReading)
          try {
            if (number === documents.failingPage) throw new Error("synthetic page failure")
            return await getTextContent(options)
          } finally {
            documents.pagesReading -= 1
          }
        }
        return page
      }
      const cleanup = pdf.cleanup.bind(pdf)
      pdf.cleanup = (keepLoadedFonts) => {
        documents.cleanups += 1
        return cleanup(keepLoadedFonts)
      }
      return pdf
    }
  }
})

const TEXT_FONTS = Object.values(StandardFonts).filter((font) => !/Symbol|Zapf/.test(font))
const line = (page: number, font: number) => `Halaman ${page} memakai huruf ${font} untuk materi pecahan`
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

async function pdfWithFonts(
  pageCount: number,
  fontsOnPage: (page: number) => Array<number> = () => [],
  descriptors = true
) {
  const doc = await PDFDocument.create()
  const fonts = await Promise.all(TEXT_FONTS.map((name) => doc.embedFont(name)))
  for (let number = 1; number <= pageCount; number++) {
    const page = doc.addPage()
    fontsOnPage(number).forEach((font, row) =>
      page.drawText(line(number, font), { x: 40, y: 700 - row * 20, size: 12, font: fonts[font]! })
    )
  }
  await doc.flush()
  for (const font of descriptors ? fonts : []) {
    const descriptor = doc.context.obj({ Type: "FontDescriptor", FontName: font.name, Flags: 32 })
    doc.context.lookup(font.ref, PDFDict).set(PDFName.of("FontDescriptor"), doc.context.register(descriptor))
  }
  return Buffer.from(await doc.save())
}

const closed = () => documents.opened.map((task) => task.destroyed)

beforeEach(() => {
  Object.assign(documents, { opened: [], pagesReading: 0, mostPagesReading: 0, cleanups: 0, failingPage: 0 })
})

it("keeps page numbers, reports scans and rejects more than 60 pages", async () => {
  expect(await extractPdfText(await pdfWithFonts(2, (page) => page === 2 ? [0] : []))).toEqual({
    _tag: "ok",
    pageCount: 2,
    pages: [{ page: 2, text: line(2, 0) }],
    text: line(2, 0)
  })
  expect(await extractPdfText(await pdfWithFonts(1))).toEqual({ _tag: "scanned", pageCount: 1 })
  expect(await extractPdfText(await pdfWithFonts(61))).toEqual({ _tag: "too_many_pages", pageCount: 61 })
})

it("fails closed on an /Encrypt key and ignores longer names", async () => {
  const plain = await pdfWithFonts(2)
  const count = (suffix: string) => readPdfPageCount(Buffer.concat([plain, Buffer.from(suffix, "latin1")]))
  await expect(count("\ntrailer\n<< /Encrypt 5 0 R >>\n")).rejects.toThrow(/encrypt/i)
  const markers = [..." \t\n\r\u000b\f\u00a0"].map((space) => `/Encrypt${space}5 0 R`)
  for (
    const marker of [...markers, "/Encrypt/Standard", "/Encrypt<< /Filter /Standard >>", "/EncryptX /Encrypt/Standard"]
  ) {
    await expect(count(`\n% ${marker}\n`)).rejects.toThrow("Encrypted PDF files are not supported")
  }
  await expect(count("\n% /EncryptedNotes /EncryptX\n")).resolves.toBe(2)
  await expect(count("\n/Encrypt")).resolves.toBe(2)
})

it("reads one page at a time and releases fonts that later pages stopped using", async () => {
  const pages = range(1, 13).map((page) => ({ page, text: line(page, page - 1) }))
  expect(await extractPdfText(await pdfWithFonts(12, (page) => [page - 1]))).toEqual({
    _tag: "ok",
    pageCount: 12,
    pages,
    text: pages.map((p) => p.text).join("\n\n")
  })
  expect(documents.cleanups).toBeGreaterThan(0)
  expect(documents.mostPagesReading).toBe(1)
  expect(closed()).toEqual([true])
})

it.each([
  ["keeps fonts every page shares", 12, () => range(0, 12), true, 0, 0],
  ["keeps fonts on pages that use many", 60, (p: number) => p % 2 ? range(6, 12) : range(0, 6), true, 0, 0],
  ["releases unrecognisable fonts at most thrice", 60, (p: number) => [0, 1].map((f) => f + (p % 6) * 2), false, 1, 3]
])("%s", async (_, count, fonts, descriptors, min, max) => {
  const result = await extractPdfText(await pdfWithFonts(count, fonts, descriptors))
  expect(result).toMatchObject({ _tag: "ok", pages: range(1, count + 1).map((page) => ({ page })) })
  expect(result).toMatchObject({ text: expect.stringContaining(line(count, fonts(count).at(-1)!)) })
  expect(documents.cleanups).toBeGreaterThanOrEqual(min)
  expect(documents.cleanups).toBeLessThanOrEqual(max)
})

it("closes the document and returns no partial pages when a later page fails", async () => {
  documents.failingPage = 3
  expect(await extractPdfText(await pdfWithFonts(3, () => [0]))).toEqual({ _tag: "scanned", pageCount: 3 })
  expect(closed()).toEqual([true])
})
