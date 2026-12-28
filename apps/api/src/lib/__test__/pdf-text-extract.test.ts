import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { PDFDocument, StandardFonts } from "pdf-lib"
import { describe, expect, it } from "vitest"
import { extractPdfText, readPdfPageCount } from "../pdf-text-extract"

const fixturePath = join(
  fileURLToPath(new URL("../../__test__/fixtures/sample-worksheet.pdf", import.meta.url))
)

describe("extractPdfText", () => {
  it("rejects a PDF longer than 60 pages", async () => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 61; i++) doc.addPage()
    const bytes = Buffer.from(await doc.save())

    const result = await extractPdfText(bytes)

    expect(result).toEqual({ _tag: "too_many_pages", pageCount: 61 })
  })

  it("reports a blank PDF as a scan", async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const bytes = Buffer.from(await doc.save())

    const result = await extractPdfText(bytes)

    expect(result).toEqual({ _tag: "scanned", pageCount: 1 })
  })

  it("keeps the page number of extracted text", async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    doc.addPage()
    const page = doc.addPage()
    page.drawText("Ekosistem dan lingkungan sekitar sekolah untuk ujian IPAS.", {
      x: 50,
      y: 700,
      size: 12,
      font
    })
    const bytes = Buffer.from(await doc.save())

    const result = await extractPdfText(bytes)

    expect(result._tag).toBe("ok")
    if (result._tag !== "ok") return
    expect(result.pageCount).toBe(2)
    expect(result.pages).toEqual([
      {
        page: 2,
        text: expect.stringContaining("Ekosistem")
      }
    ])
  })

  it("extracts text from a valid pdf-lib worksheet PDF", async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const page = doc.addPage()
    page.drawText("Ekosistem dan lingkungan sekitar sekolah untuk ujian IPAS.", {
      x: 50,
      y: 700,
      size: 12,
      font
    })
    const bytes = Buffer.from(await doc.save())

    const result = await extractPdfText(bytes)

    expect(result.pageCount).toBeGreaterThan(0)
    expect(result.text.toLowerCase()).toContain("ekosistem")
  })

  it("fails closed when the PDF is encrypted", async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const plain = Buffer.from(await doc.save())
    const bytes = Buffer.concat([plain, Buffer.from("\ntrailer\n<< /Encrypt 5 0 R >>\n")])

    await expect(readPdfPageCount(bytes)).rejects.toThrow(/encrypt/i)
  })

  it.each([
    ["space", "/Encrypt 5 0 R"],
    ["tab", "/Encrypt\t5 0 R"],
    ["line feed", "/Encrypt\n5 0 R"],
    ["carriage return", "/Encrypt\r5 0 R"],
    ["vertical tab", "/Encrypt\u000b5 0 R"],
    ["form feed", "/Encrypt\f5 0 R"],
    ["no-break space", "/Encrypt\u00a05 0 R"],
    ["name", "/Encrypt/Standard"],
    ["dictionary", "/Encrypt<< /Filter /Standard >>"],
    ["delimiter after an earlier longer name", "/EncryptX /Encrypt/Standard"]
  ])("fails closed when an /Encrypt key is followed by a %s", async (_label, marker) => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const plain = Buffer.from(await doc.save())
    const bytes = Buffer.concat([plain, Buffer.from(`\n% ${marker}\n`, "latin1")])

    await expect(readPdfPageCount(bytes)).rejects.toThrow("Encrypted PDF files are not supported")
  })

  it("reads the page count when a longer name only starts with /Encrypt", async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    doc.addPage()
    const plain = Buffer.from(await doc.save())
    const bytes = Buffer.concat([plain, Buffer.from("\n% /EncryptedNotes /EncryptX\n")])

    await expect(readPdfPageCount(bytes)).resolves.toBe(2)
  })

  it("reads the page count when /Encrypt ends the file without a delimiter", async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const plain = Buffer.from(await doc.save())

    await expect(readPdfPageCount(Buffer.concat([plain, Buffer.from("\n/Encrypt")]))).resolves.toBe(1)
  })

  it("does not throw on the legacy minimal fixture PDF", async () => {
    const bytes = readFileSync(fixturePath)

    const result = await extractPdfText(bytes)

    expect(result.pageCount).toBeGreaterThan(0)
    expect(result.text.length).toBeGreaterThan(0)
  })
})
