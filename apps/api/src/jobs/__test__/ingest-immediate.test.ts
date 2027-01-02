import { Effect, Layer } from "effect"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ParseSpeeds } from "pdf-lib"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { ObjectStorage } from "../../api/services/object-storage"
import type * as PdfTextExtract from "../../lib/pdf-text-extract"
import { createPdfUpload } from "../../lib/pdf-upload-service"
import { processQueuedIngestJobs, runIngestJob } from "../ingest-worker"

const extraction = vi.hoisted(() => ({ calls: 0, gate: Promise.resolve() }))

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))
vi.mock("../../lib/pdf-text-extract", async (importOriginal) => {
  const actual = await importOriginal<typeof PdfTextExtract>()
  return {
    ...actual,
    extractPdfText: async (...args: Parameters<typeof actual.extractPdfText>) => {
      extraction.calls += 1
      await extraction.gate
      return actual.extractPdfText(...args)
    }
  }
})

const pdf = readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf"))
let fixture: SqliteD1Fixture

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  extraction.calls = 0
  extraction.gate = Promise.resolve()
})
afterEach(() => fixture.close())

function run<A, E, R>(effect: Effect.Effect<A, E, R>): Promise<A> {
  const storage = Layer.succeed(ObjectStorage, {
    getObject: () => Effect.succeed(pdf),
    requireObject: () => Effect.void,
    putObject: () => Effect.void,
    deleteObject: () => Effect.void
  })
  return Effect.runPromise(
    effect.pipe(Effect.provide(Layer.merge(fixture.layer, storage))) as Effect.Effect<A, E, never>
  )
}

const uploadNow = () =>
  run(
    createPdfUpload("teacher", { name: "materi.pdf", type: "application/pdf", content: pdf }, ParseSpeeds.Fastest, true)
  )

it("ingests during the upload and leaves nothing for the queue", async () => {
  expect((await uploadNow()).status).toBe("ready")
  expect(await run(processQueuedIngestJobs())).toBe(0)
  expect(extraction.calls).toBe(1)
})

it("leaves an overlapping upload queued for the worker", async () => {
  let release = () => {}
  extraction.gate = new Promise((resolve) => {
    release = resolve
  })
  const first = uploadNow()
  await vi.waitFor(() => expect(extraction.calls).toBe(1))
  expect((await uploadNow()).status).toBe("processing")
  release()
  expect((await first).status).toBe("ready")
  expect(await run(processQueuedIngestJobs())).toBe(1)
})

it("runs one job once when two runners race for it", async () => {
  fixture.store.prepare(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES ('p','teacher','a.pdf',1,'k','uploaded')"
  ).run()
  fixture.store.prepare("INSERT INTO ingest_jobs (id,pdf_upload_id,status) VALUES ('j','p','queued')").run()
  const claims = await Promise.all([run(runIngestJob("p", "j")), run(runIngestJob("p", "j"))])
  expect(claims.filter((claimed) => claimed)).toHaveLength(1)
  expect(extraction.calls).toBe(1)
})
