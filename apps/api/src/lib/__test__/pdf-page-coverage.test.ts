import { ingestJobs } from "@teacher-exam/db/schema"
import { Effect, Layer } from "effect"
import { PDFDocument, StandardFonts } from "pdf-lib"
import { expect, it } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { makePdfUploadHandlers } from "../../api/bridge/pdf-upload-handlers"
import { TestAuthServiceLayer } from "../../api/services/auth-service"
import { ObjectStorage } from "../../api/services/object-storage"
import { runIngestJob } from "../../jobs/ingest-worker"

const PDF_ID = "11111111-1111-4111-8111-111111111111"
const JOB_ID = "22222222-2222-4222-8222-222222222222"
const TEXT = "Ekosistem dan lingkungan sekitar sekolah untuk ujian IPAS."

async function ingest(pageTexts: ReadonlyArray<string>, edit = (raw: string) => raw) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const text of pageTexts) {
    const page = doc.addPage()
    if (text !== "") page.drawText(text, { x: 40, y: 700, size: 12, font })
  }
  const bytes = Buffer.from(edit(Buffer.from(await doc.save({ useObjectStreams: false })).toString("latin1")), "latin1")
  const app = createTestApp()
  app.seed.pdfUpload({ id: PDF_ID, fileSize: bytes.length, status: "uploaded" })
  app.insert(ingestJobs, { id: JOB_ID, pdfUploadId: PDF_ID })
  const storage = Layer.succeed(ObjectStorage, {
    getObject: () => Effect.succeed(bytes),
    requireObject: () => Effect.void,
    putObject: () => Effect.void,
    deleteObject: () => Effect.void
  })
  await app.run(Effect.either(runIngestJob(PDF_ID, JOB_ID)).pipe(Effect.provide(storage)))
  const detail = async (userId = "teacher") => {
    const auth = TestAuthServiceLayer({
      getSession: () =>
        Effect.succeed({ user: { id: userId, email: `${userId}@example.invalid` }, session: { id: "s", userId } })
    })
    const handlers = makePdfUploadHandlers((effect) => app.run(effect.pipe(Effect.provide(auth))) as never)
    const response = await handlers.getDetail(new Request(`http://localhost/api/pdf-uploads/${PDF_ID}`), PDF_ID)
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }
  return { app, detail }
}

it("names the pages without readable text, only to the owner", async () => {
  const { app, detail } = await ingest([TEXT, "", "Gambar 1", ""])
  expect(await detail()).toMatchObject({
    status: 200,
    body: { status: "ready", pageCount: 4, pagesWithoutText: [2, 3, 4] }
  })
  expect(await detail("other")).toEqual({ status: 404, body: { error: "PDF tidak ditemukan." } })

  app.store.exec("UPDATE document_chunks SET metadata = '{}'")
  const legacy = await detail()
  expect(legacy.body).toMatchObject({ status: "ready", pageCount: 4 })
  expect(legacy.body).not.toHaveProperty("pagesWithoutText")
})

it.each([
  [
    "a malformed page tree",
    [TEXT, "", ""],
    { pagesWithoutText: [2, 3] },
    (raw: string) => raw.replace("/Type /Pages", "/Type /Pagez")
  ],
  ["pages split into chunks", [Array.from({ length: 50 }, () => TEXT).join("\n"), TEXT], {
    pageCount: 2,
    pagesWithoutText: []
  }, undefined]
])("reports coverage for %s", async (_, pages, expected, edit) => {
  const { detail } = await ingest(pages, edit)
  expect((await detail()).body).toMatchObject({ status: "ready", ...expected })
})

it("keeps the scan error when no page has text", async () => {
  const { body } = await (await ingest(["", ""])).detail()
  expect(body).toMatchObject({ status: "failed", errorMessage: "PDF hasil scan belum didukung" })
  expect(body).not.toHaveProperty("pagesWithoutText")
})
