import Database from "better-sqlite3"
import { Effect, Exit, Layer } from "effect"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PDFDocument } from "pdf-lib"
import { afterEach, expect, it, vi } from "vitest"
import { CurriculumReadError, CurriculumService } from "../../api/services/curriculum-service"
import { D1DbLayer } from "../../api/services/d1-db"
import { DbLayer } from "../../api/services/db"
import { ObjectStorage } from "../../api/services/object-storage"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import { reclaimStaleRunningJobs } from "../../lib/generation-job-service"
import {
  recordQueuedGenerationFinished,
  recordQueuedGenerationRequeued,
  recordQueuedGenerationTimedOut
} from "../../lib/generation-outcomes"
import { indexCorpusSubjectGrade } from "../../lib/retrieval/index-corpus"
import type { AiService } from "../../services/AiService"
import { processQueuedGenerationJobs } from "../generation-worker"
import { processQueuedIngestJobs } from "../ingest-worker"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const migrationsDir = new URL("../../../../../packages/db/src/migrations/", import.meta.url)
const migration = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(new URL(name, migrationsDir), "utf8"))
  .join("\n")
const stores: Array<Database.Database> = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})

function fixture(
  filename = ":memory:",
  options: { readonly curriculumFails?: boolean; readonly afterRead?: (query: string) => void } = {}
) {
  const store = new Database(filename)
  stores.push(store)
  store.exec(migration)
  store.exec(`INSERT INTO user (id,name,email,username) VALUES ('teacher','Test','synthetic@example.invalid','test')`)
  const binds: Array<number> = []
  const binding = {
    prepare(query: string) {
      const statement = store.prepare(query)
      function bind(...params: Array<unknown>) {
        binds.push(params.length)
        return {
          run: async () => statement.run(...params),
          all: async () => ({ results: statement.reader ? statement.all(...params) : [statement.run(...params)] }),
          raw: async () => {
            if (statement.reader) {
              const rows = statement.raw().all(...params)
              options.afterRead?.(query)
              return rows
            }
            statement.run(...params)
            return []
          },
          execute: () => statement.run(...params)
        }
      }
      return { ...bind(), bind }
    },
    batch: async (queries: Array<{ execute: () => unknown }>) =>
      store.transaction(() => queries.map((query) => query.execute()))()
  }
  const getObject = vi.fn(() =>
    Effect.succeed(readFileSync(new URL("../../__test__/fixtures/sample-worksheet.pdf", import.meta.url)))
  )
  const layer = Layer.mergeAll(
    filename === ":memory:" ? D1DbLayer(binding) : DbLayer,
    Layer.succeed(CurriculumService, {
      getText: () =>
        options.curriculumFails === true
          ? Effect.fail(new CurriculumReadError({ cause: "synthetic missing corpus" }))
          : Effect.succeed("Teks Narasi"),
      listBabTopics: () => Effect.succeed([]),
      resetCache: () => Effect.void
    }),
    Layer.succeed(ObjectStorage, {
      getObject,
      requireObject: () => Effect.void,
      putObject: () => Effect.void,
      deleteObject: () => Effect.void
    })
  )
  return { store, binds, layer, getObject }
}

function enqueueExam(store: Database.Database) {
  store.exec(`INSERT INTO exams (id,user_id,title,subject,grade,difficulty)
    VALUES ('exam','teacher','Synthetic','bahasa_indonesia',6,'sedang')`)
  store.prepare(`INSERT INTO generation_jobs (id,exam_id,questions_target,input_json)
    VALUES ('job','exam',20,?)`).run(JSON.stringify({
    userId: "teacher",
    subject: "bahasa_indonesia",
    grade: 6,
    difficulty: "sedang",
    topics: ["Teks Narasi"],
    reviewMode: "fast",
    examType: "formatif",
    totalSoal: 20
  }))
}

const generated = JSON.stringify(Array.from({ length: 20 }, (_, i) => makeFakeQuestionShape(i + 1)))

it("recovers a stale generation exactly once on the Node SQLite layer", async () => {
  const directory = mkdtempSync(join(tmpdir(), "generation-"))
  const filename = join(directory, "test.sqlite")
  vi.stubEnv("DATABASE_URL", filename)
  try {
    const { layer, store } = fixture(filename)
    enqueueExam(store)
    store.exec("UPDATE generation_jobs SET status = 'running', started_at = 1")
    const generateRaw = vi.fn(() => Effect.succeed(generated))
    const tick = processQueuedGenerationJobs({ generateRaw } as unknown as AiService)
    await Effect.runPromise(Effect.all([tick, tick], { concurrency: 2 }).pipe(Effect.provide(layer)))
    expect(generateRaw).toHaveBeenCalledTimes(1)
    expect(store.prepare("SELECT status, questions_done FROM generation_jobs").get()).toEqual({
      status: "completed",
      questions_done: 20
    })
    expect(store.prepare("SELECT * FROM questions").all()).toHaveLength(20)
  } finally {
    vi.unstubAllEnvs()
    rmSync(directory, { recursive: true, force: true })
  }
})

it("publishes one sheet for overlapping ticks within the D1 bind budget", async () => {
  const { binds, layer, store } = fixture()
  enqueueExam(store)
  const generateRaw = vi.fn(() => Effect.succeed(generated))
  const tick = processQueuedGenerationJobs({ generateRaw } as unknown as AiService)
  const counts = await Effect.runPromise(Effect.all([tick, tick], { concurrency: 2 }).pipe(Effect.provide(layer)))
  expect(generateRaw).toHaveBeenCalledTimes(1)
  expect(counts.sort()).toEqual([0, 1])
  expect(store.prepare("SELECT status, questions_done FROM generation_jobs").get()).toEqual({
    status: "completed",
    questions_done: 20
  })
  expect(store.prepare("SELECT * FROM questions").all()).toHaveLength(20)
  expect(Math.max(...binds)).toBeLessThanOrEqual(100)
})

it("discards late AI output when a replacement attempt already owns the job", async () => {
  const { layer, store } = fixture()
  enqueueExam(store)
  const generateRaw = () =>
    Effect.sync(() => {
      store.exec("UPDATE generation_jobs SET started_at = started_at + 1800001")
      return generated
    })
  await Effect.runPromise(
    processQueuedGenerationJobs({ generateRaw } as unknown as AiService).pipe(Effect.provide(layer))
  )
  expect(store.prepare("SELECT * FROM questions").all()).toHaveLength(0)
  expect(store.prepare("SELECT status FROM generation_jobs").get()).toEqual({ status: "running" })
})

it("keeps the replacement attempt's outcome when a late worker finishes after losing its lease", async () => {
  const { layer, store } = fixture()
  enqueueExam(store)
  const generateRaw = () =>
    Effect.sync(() => {
      store.exec("UPDATE generation_jobs SET started_at = started_at + 1800001")
      store.exec(
        "UPDATE generation_outcomes SET started_at = started_at + 1800001, status = 'success', questions_count = 20"
      )
      return generated
    })
  await Effect.runPromise(
    processQueuedGenerationJobs({ generateRaw } as unknown as AiService).pipe(Effect.provide(layer))
  )
  expect(store.prepare("SELECT status, failure_stage, questions_count FROM generation_outcomes").all()).toEqual([
    { status: "success", failure_stage: null, questions_count: 20 }
  ])
})

it("counts one retry when two reclaimers act on the same stale lease", async () => {
  const { layer, store } = fixture()
  store.exec(`INSERT INTO generation_outcomes (id, mode, status, questions_target, started_at)
    VALUES ('job', 'queued', 'running', 20, 1)`)
  const stale = new Date(1)
  await Effect.runPromise(
    Effect.all([
      recordQueuedGenerationRequeued("job", stale),
      recordQueuedGenerationRequeued("job", stale),
      recordQueuedGenerationTimedOut("job", stale)
    ]).pipe(Effect.provide(layer))
  )
  expect(store.prepare("SELECT status, retry_count, failure_stage FROM generation_outcomes").get()).toEqual({
    status: "queued",
    retry_count: 1,
    failure_stage: null
  })
})

it("leaves the outcome to the worker that completes a job between the stale scan and the reclaim", async () => {
  let completeJob = (): void => undefined
  const { layer, store } = fixture(":memory:", {
    afterRead: (query) => {
      if (query.includes("from \"generation_jobs\"") && query.includes("\"started_at\" <")) completeJob()
    }
  })
  enqueueExam(store)
  store.exec("UPDATE generation_jobs SET status = 'running', started_at = 1")
  store.exec(`INSERT INTO generation_outcomes (id, mode, status, questions_target, started_at)
    VALUES ('job', 'queued', 'running', 20, 1)`)
  completeJob = () => {
    store.exec("UPDATE generation_jobs SET status = 'completed', questions_done = 20")
    completeJob = () => undefined
  }
  const success = { _tag: "success", status: 201, body: { questions: Array.from({ length: 20 }, () => ({})) } } as const
  await Effect.runPromise(
    Effect.gen(function*() {
      yield* reclaimStaleRunningJobs(60_000, new Date("2024-01-01T00:00:00.000Z"))
      yield* recordQueuedGenerationFinished("job", new Date(1), Exit.succeed(success))
    }).pipe(Effect.provide(layer))
  )
  expect(store.prepare("SELECT status FROM generation_jobs").get()).toEqual({ status: "completed" })
  expect(store.prepare("SELECT status, retry_count, questions_count FROM generation_outcomes").get()).toEqual({
    status: "success",
    retry_count: 0,
    questions_count: 20
  })
})

it("records the curriculum stage when a queued job's curriculum lookup fails", async () => {
  const { layer, store } = fixture(":memory:", { curriculumFails: true })
  enqueueExam(store)
  const generateRaw = vi.fn(() => Effect.succeed(generated))
  await Effect.runPromise(
    processQueuedGenerationJobs({ generateRaw } as unknown as AiService).pipe(Effect.provide(layer))
  )
  expect(generateRaw).not.toHaveBeenCalled()
  expect(store.prepare("SELECT status, error FROM generation_jobs").get()).toEqual({
    status: "failed",
    error: "Curriculum lookup failed"
  })
  expect(store.prepare("SELECT status, failure_stage FROM generation_outcomes").get()).toEqual({
    status: "failed",
    failure_stage: "curriculum"
  })
})

it.each(["queued", "running"])("extracts a %s PDF once, including recovery after interruption", async (status) => {
  const { binds, getObject, layer, store } = fixture()
  const pdf = await PDFDocument.create()
  for (let page = 1; page <= 17; page++) pdf.addPage().drawText(`Materi untuk halaman buku pelajaran nomor ${page}`)
  getObject.mockReturnValue(Effect.succeed(Buffer.from(await pdf.save())))
  store.exec(`INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key)
    VALUES ('pdf','teacher','sample.pdf',999,'synthetic')`)
  store.prepare("INSERT INTO ingest_jobs (id,pdf_upload_id,status,started_at) VALUES ('ingest','pdf',?,1)").run(status)
  const tick = processQueuedIngestJobs()
  const counts = await Effect.runPromise(Effect.all([tick, tick], { concurrency: 2 }).pipe(Effect.provide(layer)))
  expect(getObject).toHaveBeenCalledTimes(1)
  expect(counts.sort()).toEqual([0, 1])
  expect(store.prepare("SELECT status FROM ingest_jobs").get()).toEqual({ status: "completed" })
  expect(store.prepare("SELECT status FROM pdf_uploads").get()).toEqual({ status: "ready" })
  expect(store.prepare("SELECT * FROM document_chunks").all()).toHaveLength(17)
  const pages = store.prepare(`SELECT json_extract(metadata, '$.page') AS page, content, embedding IS NULL AS omitted
    FROM document_chunks WHERE doc_id = 'pdf' AND source = 'teacher_pdf' ORDER BY page`).all()
  expect(pages).toEqual(Array.from({ length: 17 }, (_, index) => ({
    page: index + 1,
    content: `Materi untuk halaman buku pelajaran nomor ${index + 1}`,
    omitted: 1
  })))
  expect(Math.max(...binds)).toBeLessThanOrEqual(100)
})

it("stores no chunks when a later page of the PDF cannot be read", async () => {
  const { getObject, layer, store } = fixture()
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText("Materi untuk halaman buku pelajaran nomor 1")
  const missing = pdf.addPage()
  await pdf.flush()
  pdf.context.delete(missing.ref)
  getObject.mockReturnValue(Effect.succeed(Buffer.from(await pdf.save())))
  store.exec(`INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key)
    VALUES ('pdf','teacher','sample.pdf',999,'synthetic');
    INSERT INTO ingest_jobs (id,pdf_upload_id,status) VALUES ('ingest','pdf','queued')`)

  await Effect.runPromise(processQueuedIngestJobs().pipe(Effect.provide(layer)))

  expect(store.prepare("SELECT status, error_message FROM pdf_uploads").get()).toEqual({
    status: "failed",
    error_message: "PDF hasil scan belum didukung"
  })
  expect(store.prepare("SELECT status FROM ingest_jobs").get()).toEqual({ status: "failed" })
  expect(store.prepare("SELECT * FROM document_chunks").all()).toHaveLength(0)
})

it.each(["Node SQLite", "D1"])("keeps one copy during concurrent corpus imports on %s", async (adapter) => {
  const directory = mkdtempSync(join(tmpdir(), "corpus-"))
  const filename = adapter === "D1" ? ":memory:" : join(directory, "test.sqlite")
  vi.stubEnv("DATABASE_URL", filename)
  try {
    const { layer, store } = fixture(filename)
    const index = (text: string) => indexCorpusSubjectGrade("matematika", 5, text)
    const twice = (text: string) =>
      Effect.runPromise(Effect.all([index(text), index(text)], { concurrency: 2 }).pipe(Effect.provide(layer)))
    const chunks = store.prepare("SELECT content FROM document_chunks WHERE doc_id = 'corpus:matematika:5'")
    await Effect.runPromise(indexCorpusSubjectGrade("matematika", 4, "other").pipe(Effect.provide(layer)))
    await twice("x".repeat(14_000))
    expect(chunks.all()).toHaveLength(11)
    await twice("replacement")
    expect(chunks.all()).toEqual([{ content: "replacement" }])
    expect(store.prepare("SELECT content FROM document_chunks WHERE doc_id = 'corpus:matematika:4'").all()).toEqual([
      { content: "other" }
    ])
  } finally {
    vi.unstubAllEnvs()
    rmSync(directory, { recursive: true, force: true })
  }
})

it("retains the previous curriculum when a later batch fails", async () => {
  const { layer, store } = fixture()
  const index = (text: string) =>
    Effect.runPromise(
      indexCorpusSubjectGrade("matematika", 5, text).pipe(Effect.provide(layer))
    )
  await index("previous")
  store.exec(`CREATE TRIGGER fail_insert BEFORE INSERT ON document_chunks
    WHEN json_extract(NEW.metadata, '$.chunkIndex') = 17 BEGIN SELECT RAISE(ABORT, 'fault'); END`)
  await expect(index("baru ".repeat(10_000))).rejects.toThrow()
  expect(store.prepare("SELECT content FROM document_chunks").all()).toEqual([{ content: "previous" }])
})

it("replaces over 100 curriculum chunks without oversized inserts or deletes", async () => {
  const { binds, layer, store } = fixture()
  const index = (text: string) =>
    Effect.runPromise(
      indexCorpusSubjectGrade("matematika", 5, text).pipe(Effect.provide(layer))
    )
  const first = await index("materi ".repeat(20_000))
  expect(first.chunkCount).toBeGreaterThan(100)
  const second = await index("baru ".repeat(10_000))
  expect(store.prepare("SELECT content FROM document_chunks WHERE content LIKE 'baru%' OR content LIKE '%baru%'").all())
    .toHaveLength(second.chunkCount)
  expect(store.prepare("SELECT * FROM document_chunks").all()).toHaveLength(second.chunkCount)
  expect((await index("baru ".repeat(10_000))).indexed).toBe(false)
  expect(Math.max(...binds)).toBeLessThanOrEqual(100)
})
