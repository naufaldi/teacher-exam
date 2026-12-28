import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib"
import type * as Unpdf from "unpdf"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { extractPdfText } from "../pdf-text-extract"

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

const TEXT_FONTS = [
  StandardFonts.Helvetica,
  StandardFonts.HelveticaBold,
  StandardFonts.HelveticaOblique,
  StandardFonts.HelveticaBoldOblique,
  StandardFonts.TimesRoman,
  StandardFonts.TimesRomanBold,
  StandardFonts.TimesRomanItalic,
  StandardFonts.TimesRomanBoldItalic,
  StandardFonts.Courier,
  StandardFonts.CourierBold,
  StandardFonts.CourierOblique,
  StandardFonts.CourierBoldOblique
]

async function pdfWithFonts(
  pageCount: number,
  fontsOnPage: (page: number) => ReadonlyArray<number>,
  options: { readonly descriptors: boolean } = { descriptors: true }
) {
  const doc = await PDFDocument.create()
  const fonts = await Promise.all(TEXT_FONTS.map((name) => doc.embedFont(name)))
  for (let number = 1; number <= pageCount; number++) {
    const page = doc.addPage()
    fontsOnPage(number).forEach((font, line) => {
      page.drawText(`Halaman ${number} memakai huruf ${font} untuk materi pecahan`, {
        x: 40,
        y: 700 - line * 20,
        size: 12,
        font: fonts[font]!
      })
    })
  }
  await doc.flush()
  for (const font of options.descriptors ? fonts : []) {
    const descriptor = doc.context.obj({ Type: "FontDescriptor", FontName: font.name, Flags: 32 })
    doc.context.lookup(font.ref, PDFDict).set(PDFName.of("FontDescriptor"), doc.context.register(descriptor))
  }
  return Buffer.from(await doc.save())
}

beforeEach(() => {
  Object.assign(documents, { opened: [], pagesReading: 0, mostPagesReading: 0, cleanups: 0, failingPage: 0 })
})

describe("extractPdfText memory", () => {
  it("releases fonts that later pages stopped using and keeps every page's text", async () => {
    const bytes = await pdfWithFonts(12, (page) => [page - 1])

    const result = await extractPdfText(bytes)

    expect(result).toEqual({
      _tag: "ok",
      pageCount: 12,
      pages: Array.from({ length: 12 }, (_, index) => ({
        page: index + 1,
        text: `Halaman ${index + 1} memakai huruf ${index} untuk materi pecahan`
      })),
      text: Array.from(
        { length: 12 },
        (_, index) => `Halaman ${index + 1} memakai huruf ${index} untuk materi pecahan`
      ).join("\n\n")
    })
    expect(documents.cleanups).toBeGreaterThan(0)
    expect(documents.mostPagesReading).toBe(1)
    expect(documents.opened.map((task) => task.destroyed)).toEqual([true])
  })

  it("keeps fonts that every page shares instead of parsing them again", async () => {
    const bytes = await pdfWithFonts(12, () => TEXT_FONTS.map((_, font) => font))

    const result = await extractPdfText(bytes)

    expect(result._tag).toBe("ok")
    if (result._tag !== "ok") return
    expect(result.pages.map((page) => page.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(result.pages[11]?.text).toContain("Halaman 12 memakai huruf 11 untuk materi pecahan")
    expect(documents.cleanups).toBe(0)
  })

  it("does not release fonts on pages that use many of them", async () => {
    const bytes = await pdfWithFonts(60, (page) => page % 2 === 0 ? [0, 1, 2, 3, 4, 5] : [6, 7, 8, 9, 10, 11])

    const result = await extractPdfText(bytes)

    expect(result._tag).toBe("ok")
    if (result._tag !== "ok") return
    expect(result.pages).toHaveLength(60)
    expect(result.pages[59]?.text).toContain("Halaman 60 memakai huruf 5 untuk materi pecahan")
    expect(documents.cleanups).toBe(0)
  })

  it("releases fonts at most three times when they cannot be recognised again", async () => {
    const bytes = await pdfWithFonts(60, (page) => [0, 1].map((font) => font + (page % 6) * 2), {
      descriptors: false
    })

    const result = await extractPdfText(bytes)

    expect(result._tag).toBe("ok")
    if (result._tag !== "ok") return
    expect(result.pages).toHaveLength(60)
    expect(result.pages[59]?.text).toContain("Halaman 60 memakai huruf 1 untuk materi pecahan")
    expect(documents.cleanups).toBeGreaterThan(0)
    expect(documents.cleanups).toBeLessThanOrEqual(3)
  })

  it("closes the document and returns no partial pages when a later page fails", async () => {
    const bytes = await pdfWithFonts(3, () => [0])
    documents.failingPage = 3

    const result = await extractPdfText(bytes)

    expect(result).toEqual({ _tag: "scanned", pageCount: 3 })
    expect(documents.opened.map((task) => task.destroyed)).toEqual([true])
  })
})
