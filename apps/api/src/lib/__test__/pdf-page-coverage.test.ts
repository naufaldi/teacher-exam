import { Effect, Layer } from "effect"
import { PDFDocument, StandardFonts } from "pdf-lib"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { makePdfUploadHandlers, type PdfUploadRunner } from "../../api/bridge/pdf-upload-handlers"
import { AuthService } from "../../api/services/auth-service"
import { ObjectStorage } from "../../api/services/object-storage"
import { runIngestJob } from "../../jobs/ingest-worker"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const PDF_ID = "11111111-1111-4111-8111-111111111111"
const JOB_ID = "22222222-2222-4222-8222-222222222222"
const PAGE_TEXT = "Ekosistem dan lingkungan sekitar sekolah untuk ujian IPAS."

let fixture: SqliteD1Fixture

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
})
afterEach(() => fixture.close())

async function syntheticPdf(pageTexts: ReadonlyArray<string>): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const text of pageTexts) {
    const page = doc.addPage()
    if (text !== "") page.drawText(text, { x: 40, y: 700, size: 12, font })
  }
  return Buffer.from(await doc.save())
}

async function ingest(bytes: Buffer) {
  fixture.store.prepare(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES (?,?,?,?,?,?)"
  ).run(PDF_ID, "teacher", "materi.pdf", bytes.length, "synthetic/materi.pdf", "uploaded")
  fixture.store.prepare("INSERT INTO ingest_jobs (id,pdf_upload_id,status) VALUES (?,?,?)")
    .run(JOB_ID, PDF_ID, "queued")
  const layer = Layer.merge(
    fixture.layer,
    Layer.succeed(ObjectStorage, {
      getObject: () => Effect.succeed(bytes),
      requireObject: () => Effect.void,
      putObject: () => Effect.void,
      deleteObject: () => Effect.void
    })
  )
  await Effect.runPromise(Effect.either(runIngestJob(PDF_ID, JOB_ID)).pipe(Effect.provide(layer)))
}

async function getDetailAs(userId: string) {
  const run: PdfUploadRunner = (effect) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(AuthService, {
          getSession: () =>
            Effect.succeed({ user: { id: userId, email: `${userId}@example.invalid` }, session: { id: "s", userId } }),
          signInEmail: () => Effect.die("unused")
        }),
        Effect.provide(fixture.layer)
      ) as Effect.Effect<never, never, never>
    )
  const response = await makePdfUploadHandlers(run).getDetail(
    new Request(`http://localhost/api/pdf-uploads/${PDF_ID}`),
    PDF_ID
  )
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}

it("names the pages without readable text when only one of four pages has text", async () => {
  await ingest(await syntheticPdf([PAGE_TEXT, "", "Gambar 1", ""]))

  const detail = await getDetailAs("teacher")

  expect(detail.status).toBe(200)
  expect(detail.body).toMatchObject({ status: "ready", pageCount: 4, pagesWithoutText: [2, 3, 4] })
})

it("names the pages without text in a slightly malformed PDF whose page tree pdf-lib cannot read", async () => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage().drawText(PAGE_TEXT, { x: 40, y: 700, size: 12, font })
  doc.addPage()
  doc.addPage()
  const raw = Buffer.from(await doc.save({ useObjectStreams: false })).toString("latin1")
  await ingest(Buffer.from(raw.replace("/Type /Pages", "/Type /Pagez"), "latin1"))

  const detail = await getDetailAs("teacher")

  expect(detail.body).toMatchObject({ status: "ready", pagesWithoutText: [2, 3] })
})

it("reports no missing pages when every page has text, including pages split into several chunks", async () => {
  await ingest(await syntheticPdf([Array.from({ length: 50 }, () => PAGE_TEXT).join("\n"), PAGE_TEXT]))

  const detail = await getDetailAs("teacher")

  expect(detail.body).toMatchObject({ status: "ready", pageCount: 2, pagesWithoutText: [] })
})

it("keeps the scan error and adds no page list when no page has text", async () => {
  await ingest(await syntheticPdf(["", ""]))

  const detail = await getDetailAs("teacher")

  expect(detail.body).toMatchObject({ status: "failed", errorMessage: "PDF hasil scan belum didukung" })
  expect(detail.body).not.toHaveProperty("pagesWithoutText")
})

it("does not guess for an older upload whose chunks have no page number", async () => {
  await ingest(await syntheticPdf([PAGE_TEXT, ""]))
  fixture.store.prepare("UPDATE document_chunks SET metadata = '{}'").run()

  const detail = await getDetailAs("teacher")

  expect(detail.body).toMatchObject({ status: "ready", pageCount: 2 })
  expect(detail.body).not.toHaveProperty("pagesWithoutText")
})

it("does not reveal page information to another teacher", async () => {
  await ingest(await syntheticPdf([PAGE_TEXT, ""]))

  const detail = await getDetailAs("other")

  expect(detail).toEqual({ status: 404, body: { error: "PDF tidak ditemukan." } })
})
