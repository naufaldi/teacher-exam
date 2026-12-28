import { Effect } from "effect"
import { File } from "node:buffer"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { ParseSpeeds, PDFDocument } from "pdf-lib"
import { describe, expect, it } from "vitest"
import { validatePdfUploadFile } from "../../../lib/pdf-upload-service.js"

const fixturePath = join(
  fileURLToPath(new URL("../../../__test__/fixtures/sample-worksheet.pdf", import.meta.url))
)

describe("validatePdfUploadFile", () => {
  it("accepts a small PDF file", async () => {
    const file = new File([readFileSync(fixturePath)], "worksheet.pdf", { type: "application/pdf" })
    const bytes = await Effect.runPromise(validatePdfUploadFile(file))
    expect(bytes.length).toBeGreaterThan(0)
  })

  it("rejects non-PDF files", async () => {
    const file = new File([Buffer.from("hello")], "notes.txt", { type: "text/plain" })
    const result = await Effect.runPromise(Effect.either(validatePdfUploadFile(file)))
    expect(result._tag).toBe("Left")
    if (result._tag === "Left") {
      expect(result.left.status).toBe(415)
    }
  })

  it("rejects a PDF with more than 60 pages", async () => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 61; i++) doc.addPage()
    const bytes = Buffer.from(await doc.save())
    const file = new File([bytes], "terlalu-panjang.pdf", { type: "application/pdf" })

    const result = await Effect.runPromise(Effect.either(validatePdfUploadFile(file)))

    expect(result._tag).toBe("Left")
    if (result._tag === "Left") {
      expect(result.left.status).toBe(413)
      expect(result.left.message).toBe("PDF maksimal 60 halaman.")
    }
  })

  it.each([
    ["lets other work run while counting pages by default, as the Node server needs", undefined, true],
    [
      "counts pages without a pause at Fastest, so Worker uploads never hold two parsed PDFs",
      ParseSpeeds.Fastest,
      false
    ]
  ])("%s", async (_label, speed, expected) => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 60; i++) doc.addPage()
    for (let i = 0; i < 500; i++) doc.context.register(doc.context.obj({ Nomor: i }))
    const content = Buffer.from(await doc.save({ useObjectStreams: false }))

    let otherWorkRan = false
    setTimeout(() => {
      otherWorkRan = true
    }, 0)
    const stored = await Effect.runPromise(
      validatePdfUploadFile({ name: "materi.pdf", type: "application/pdf", content }, speed)
    )

    expect(otherWorkRan).toBe(expected)
    expect(stored).toBe(content)
  })

  it("rejects a .pdf filename when bytes are not a PDF magic header", async () => {
    const file = new File([Buffer.from("not-a-real-pdf")], "fake.pdf", { type: "application/pdf" })
    const result = await Effect.runPromise(Effect.either(validatePdfUploadFile(file)))
    expect(result._tag).toBe("Left")
    if (result._tag === "Left") {
      expect(result.left.status).toBe(415)
      expect(result.left.message).toMatch(/PDF/i)
    }
  })
})
