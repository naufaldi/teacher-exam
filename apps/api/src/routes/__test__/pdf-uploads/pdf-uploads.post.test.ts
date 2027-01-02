import { Effect } from "effect"
import { ParseSpeeds, PDFDocument } from "pdf-lib"
import { expect, it } from "vitest"
import { pdfWithPages, samplePdf, withJobServices } from "../../../__test__/jobs-fixture"
import { createTestApp } from "../../../__test__/sqlite-test-app"
import { makePdfUploadHandlers } from "../../../api/bridge/pdf-upload-handlers"
import { TestAuthServiceLayer } from "../../../api/services/auth-service"
import { validatePdfUploadFile } from "../../../lib/pdf-upload-service"

const MAX = 10 * 1024 * 1024
let users = 0
const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/pdf-uploads", { method: "POST", body, headers, duplex: "half" } as RequestInit)

function setup() {
  const t = withJobServices(createTestApp())
  const { id } = t.seed.user({ id: `uploader-${++users}` })
  const auth = TestAuthServiceLayer({
    getSession: () => Effect.succeed({ user: { id, email: "u@example.invalid" }, session: { id, userId: id } })
  })
  const handlers = makePdfUploadHandlers((effect) => t.exec(Effect.provide(effect, auth)))
  const send = async (body: BodyInit | Request, headers: Record<string, string> = {}) => {
    const res = await handlers.post(body instanceof Request ? body : post(body, headers))
    return [res.status, await res.json()]
  }
  const upload = (content: Buffer, name = "materi.pdf", type = "application/pdf", field = "file") => {
    const form = new FormData()
    form.set(field, new File([content], name, { type }))
    return send(form)
  }
  return { ...t, handlers, send, upload }
}

it("stores a PDF sent in a browser form or a form that needs the native parser", async () => {
  const t = setup()
  expect(await t.upload(samplePdf)).toEqual([201, expect.objectContaining({ status: "ready", filename: "materi.pdf" })])
  const form = new FormData()
  form.set("other", "1")
  form.set("file", new File([samplePdf], "kedua.pdf", { type: "application/pdf" }))
  expect(await t.send(form)).toEqual([201, expect.objectContaining({ filename: "kedua.pdf" })])
  expect(t.storage.objects.size).toBe(2)
})

it("refuses files that are not usable PDFs", async () => {
  const t = setup()
  const invalid = [415, { error: "File bukan PDF yang valid." }]
  expect(await t.upload(samplePdf, "notes.txt", "text/plain")).toEqual([415, {
    error: "Hanya file PDF yang didukung."
  }])
  expect(await t.upload(Buffer.from("not-a-real-pdf"))).toEqual(invalid)
  expect(await t.upload(Buffer.concat([samplePdf, Buffer.from("\n/Encrypt 5 0 R")]))).toEqual(invalid)
  expect(await t.upload(Buffer.alloc(0))).toEqual([415, { error: "File PDF kosong." }])
  expect(await t.upload(await pdfWithPages(Array(61).fill("")))).toEqual([413, { error: "PDF maksimal 60 halaman." }])
  expect(await t.upload(await pdfWithPages([""]))).toEqual([415, { error: "PDF hasil scan belum didukung" }])
  expect(await t.upload(samplePdf, "a.pdf", "application/pdf", "lain")).toEqual([
    400,
    { error: "Field file wajib berisi PDF." }
  ])
  expect(await t.send("nope")).toEqual([400, { error: "Invalid multipart body" }])
})

it("answers 500 without details on a database error and 429 after ten requests", async () => {
  const t = setup()
  const list = () => t.handlers.getList(new Request("http://localhost/api/pdf-uploads"))
  for (let i = 0; i < 9; i++) expect((await list()).status).toBe(200)
  t.store.exec("ALTER TABLE pdf_uploads RENAME TO gone")
  const failed = await list()
  expect([failed.status, await failed.json()]).toEqual([500, { error: "Database error" }])
  const limited = await list()
  expect(limited.status).toBe(429)
  expect(limited.headers.get("Retry-After")).toBe(
    String((await limited.json() as { retryAfterSec: number }).retryAfterSec)
  )
})

it.each(["-1", "abc", "1e8", "", String(MAX + 64 * 1024 + 1)])(
  "rejects an oversized body with Content-Length %j",
  async (length) => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new Uint8Array(MAX + 128 * 1024)),
      cancel: () => void (cancelled = true)
    })
    const headers = {
      "content-type": "multipart/form-data; boundary=batas",
      ...(length ? { "content-length": length } : {})
    }
    const request = post(body, headers)
    expect(await setup().send(request)).toEqual([413, { error: "Ukuran PDF maksimal 10 MB." }])
    const counted = length.length < 5
    expect([request.bodyUsed, cancelled]).toEqual([counted, counted])
  }
)

it.each([[undefined, true], [ParseSpeeds.Fastest, false]])(
  "counts pages at speed %s without copying the bytes (yields: %s)",
  async (speed, yields) => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 60; i++) doc.addPage()
    for (let i = 0; i < 500; i++) doc.context.register(doc.context.obj({ Nomor: i }))
    const content = Buffer.from(await doc.save({ useObjectStreams: false }))
    let yielded = false
    setTimeout(() => (yielded = true), 0)
    const stored = await Effect.runPromise(
      validatePdfUploadFile({ name: "materi.pdf", type: "application/pdf", content }, speed)
    )
    expect(yielded).toBe(yields)
    expect(stored).toBe(content)
  }
)
