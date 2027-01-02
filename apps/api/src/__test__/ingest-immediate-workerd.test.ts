import type { Miniflare } from "miniflare"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, expect, test } from "vitest"
import { dryRunWorker, seedDevGuru, startWorker } from "./fixtures/workerd"

const origin = "http://localhost:8787"
const samplePdf = readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf"))

let mf: Miniflare
let cookie: string

beforeAll(async () => {
  mf = startWorker(dryRunWorker({ nodeEnv: "development" }).out)
  await seedDevGuru(mf)
  const login = await mf.dispatchFetch(`${origin}/api/dev/login`, { method: "POST", headers: { origin } })
  cookie = login.headers.get("set-cookie")!.split(";")[0]!
}, 180_000)

afterAll(async () => {
  await mf?.dispose()
})

async function upload(bytes: Uint8Array) {
  const form = new FormData()
  form.append("file", new File([new Uint8Array(bytes)], "materi.pdf", { type: "application/pdf" }))
  const encoded = new Response(form)
  const response = await mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
    method: "POST",
    headers: { cookie, origin, "content-type": encoded.headers.get("content-type")! },
    body: await encoded.arrayBuffer()
  })
  expect(response.status).toBe(201)
  return await response.json() as { id: string; status: string }
}

async function detail(id: string) {
  const response = await mf.dispatchFetch(`${origin}/api/pdf-uploads/${id}`, { headers: { cookie, origin } })
  return await response.json() as { status: string; errorMessage?: string }
}

async function runCron() {
  const worker = await mf.getWorker() as unknown as { scheduled: (options: { cron: string }) => Promise<unknown> }
  await worker.scheduled({ cron: "* * * * *" })
}

test("an uploaded PDF is ready without waiting for the cron", async () => {
  const created = await upload(samplePdf)
  expect(created.status).toBe("ready")
  expect((await detail(created.id)).status).toBe("ready")
})

test("a scanned PDF still reports the scan message through its detail", async () => {
  const blank = await PDFDocument.create()
  blank.addPage()
  const created = await upload(await blank.save())
  expect(created.status).toBe("processing")
  expect(await detail(created.id)).toMatchObject({
    status: "failed",
    errorMessage: "PDF hasil scan belum didukung"
  })
})

test("the cron recovers an ingest abandoned for a few minutes", async () => {
  const { id } = await upload(samplePdf)
  const db = await mf.getD1Database("DB")
  await db.batch([
    db.prepare("UPDATE pdf_uploads SET status = 'processing' WHERE id = ?").bind(id),
    db.prepare("UPDATE ingest_jobs SET status = 'running', started_at = ? WHERE pdf_upload_id = ?")
      .bind(Date.now() - 5 * 60_000, id)
  ])
  await runCron()
  expect((await detail(id)).status).toBe("ready")
})
