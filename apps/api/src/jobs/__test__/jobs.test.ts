import { Effect, Exit } from "effect"
import { ParseSpeeds, PDFDocument } from "pdf-lib"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { fakeAi, fakeExamReply } from "../../__test__/fake-exam-ai"
import { interceptD1, pdfWithPages, samplePdf, withJobServices } from "../../__test__/jobs-fixture"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { reclaimStaleRunningJobs } from "../../lib/generation-job-service"
import {
  recordQueuedGenerationFinished,
  recordQueuedGenerationRequeued,
  recordQueuedGenerationTimedOut
} from "../../lib/generation-outcomes"
import { createPdfUpload, loadReadyPdfUpload } from "../../lib/pdf-upload-service"
import { indexCorpusSubjectGrade } from "../../lib/retrieval/index-corpus"
import { processQueuedGenerationJobs } from "../generation-worker"
import { processQueuedIngestJobs, runIngestJob } from "../ingest-worker"
import { startBackgroundWorkers } from "../poll-workers"

const setup = (driver: "node" | "d1" = "d1") => withJobServices(createTestApp({ driver }))
type Jobs = ReturnType<typeof setup>
const twice = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.all([effect, effect], { concurrency: 2 })
const reply = (user: string) => JSON.stringify(fakeExamReply(user))
const pageText = (page: number) => `Materi untuk halaman buku pelajaran nomor ${page}`

function enqueueExam(t: Jobs, totalSoal = 20, id = "job") {
  const examId = t.seed.exam({ subject: "bahasa_indonesia", grade: 6 }).id
  const inputJson = {
    userId: "teacher",
    subject: "bahasa_indonesia",
    grade: 6,
    difficulty: "sedang",
    topics: ["Teks Narasi"],
    reviewMode: "fast",
    examType: "formatif",
    totalSoal
  }
  t.seed.job({ id, examId, questionsTarget: totalSoal, inputJson })
}

const aiThat = (onCall: () => unknown = () => undefined) => {
  const generateRaw = vi.fn(({ user }: { user: string }) =>
    Effect.sync(() => {
      onCall()
      return reply(user)
    })
  )
  return { generateRaw, tick: processQueuedGenerationJobs(fakeAi({ generateRaw })) }
}

const staleOutcome = (t: Jobs) =>
  t.store.exec(`INSERT INTO generation_outcomes (id, mode, status, questions_target, started_at)
    VALUES ('job', 'queued', 'running', 20, 1)`)

describe("generation jobs", () => {
  it.each([["node", "running"], ["d1", "queued"]] as const)(
    "publishes one sheet on %s when ticks overlap on a %s job",
    async (driver, status) => {
      const t = setup(driver)
      enqueueExam(t)
      t.store.prepare("UPDATE generation_jobs SET status = ?, started_at = 1").run(status)
      const { generateRaw, tick } = aiThat()
      const counts = await t.exec(twice(tick))
      if (driver === "d1") expect(counts.sort()).toEqual([0, 1])
      expect(generateRaw).toHaveBeenCalledTimes(1)
      expect(t.row("SELECT status, questions_done FROM generation_jobs")).toEqual({
        status: "completed",
        questions_done: 20
      })
      expect(t.rows("SELECT id FROM questions")).toHaveLength(20)
    }
  )

  it.each([false, true])("discards late output after losing the lease (replacement finished: %s)", async (done) => {
    const t = setup()
    enqueueExam(t)
    await t.exec(
      aiThat(() => {
        t.store.exec("UPDATE generation_jobs SET started_at = started_at + 1800001")
        if (done) {
          t.store.exec(
            "UPDATE generation_outcomes SET started_at = started_at + 1800001, status = 'success', questions_count = 20"
          )
        }
      }).tick
    )
    expect(t.rows("SELECT id FROM questions")).toHaveLength(0)
    expect(t.row("SELECT status FROM generation_jobs")).toEqual({ status: "running" })
    if (done) {
      expect(t.rows("SELECT status, failure_stage, questions_count FROM generation_outcomes")).toEqual([
        { status: "success", failure_stage: null, questions_count: 20 }
      ])
    }
  })

  it("counts one retry when two reclaimers act on the same stale lease", async () => {
    const t = setup()
    staleOutcome(t)
    const stale = new Date(1)
    await t.exec(Effect.all([
      recordQueuedGenerationRequeued("job", stale),
      recordQueuedGenerationRequeued("job", stale),
      recordQueuedGenerationTimedOut("job", stale)
    ]))
    expect(t.row("SELECT status, retry_count, failure_stage FROM generation_outcomes")).toEqual({
      status: "queued",
      retry_count: 1,
      failure_stage: null
    })
  })

  it("leaves the outcome to the worker that completes a job between the stale scan and the reclaim", async () => {
    const t = setup()
    enqueueExam(t)
    t.store.exec("UPDATE generation_jobs SET status = 'running', started_at = 1")
    staleOutcome(t)
    const hooks = await interceptD1(t, {
      afterRead: (query) => {
        if (!query.includes("from \"generation_jobs\"") || !query.includes("\"started_at\" <")) return
        t.store.exec("UPDATE generation_jobs SET status = 'completed', questions_done = 20")
        delete hooks.afterRead
      }
    })
    const body = { questions: Array.from({ length: 20 }, () => ({})) }
    await t.exec(reclaimStaleRunningJobs(60_000, new Date("2024-01-01T00:00:00.000Z")))
    await t.exec(
      recordQueuedGenerationFinished("job", new Date(1), Exit.succeed({ _tag: "success", status: 201, body }))
    )
    expect(t.row("SELECT status FROM generation_jobs")).toEqual({ status: "completed" })
    expect(t.row("SELECT status, retry_count, questions_count FROM generation_outcomes")).toEqual({
      status: "success",
      retry_count: 0,
      questions_count: 20
    })
  })

  it("records the curriculum stage when a queued job's curriculum lookup fails", async () => {
    const t = setup()
    t.storage.curriculumFails = true
    enqueueExam(t)
    const { generateRaw, tick } = aiThat()
    await t.exec(tick)
    expect(generateRaw).not.toHaveBeenCalled()
    expect(t.row("SELECT status, error FROM generation_jobs")).toEqual({
      status: "failed",
      error: "Curriculum lookup failed"
    })
    expect(t.row("SELECT status, failure_stage FROM generation_outcomes")).toEqual({
      status: "failed",
      failure_stage: "curriculum"
    })
  })

  it("keeps a backlog within the worker cap and still finishes every queued sheet", async () => {
    const t = setup()
    for (let i = 0; i < 12; i++) enqueueExam(t, 5, `job-${i}`)
    let inFlight = 0
    let peak = 0
    const releases: Array<() => void> = []
    const aiService = fakeAi({
      generateRaw: ({ user }) =>
        Effect.async<string>((resume) => {
          peak = Math.max(peak, ++inFlight)
          releases.push(() => {
            inFlight -= 1
            resume(Effect.succeed(reply(user)))
          })
        })
    })
    onTestFinished(startBackgroundWorkers({ layer: t.layer, aiService, intervalMs: 5 }))
    await vi.waitFor(() => expect(inFlight).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(peak).toBeLessThanOrEqual(4)
    await vi.waitFor(() => {
      for (const release of releases.splice(0)) release()
      expect(t.rows("SELECT id FROM generation_jobs WHERE status = 'completed'")).toHaveLength(12)
    }, { timeout: 4000, interval: 10 })
    expect(peak).toBeLessThanOrEqual(4)
  })
})

describe("ingest jobs", () => {
  const uploadNow = (t: Jobs) =>
    t.exec(
      createPdfUpload(
        "teacher",
        { name: "m.pdf", type: "application/pdf", content: samplePdf },
        ParseSpeeds.Fastest,
        true
      )
    )

  it.each(["queued", "running"])("extracts a %s PDF once, including recovery after interruption", async (status) => {
    const t = setup()
    const pages = Array.from({ length: 17 }, (_, i) => pageText(i + 1))
    t.queueIngest(await pdfWithPages(pages), status, 1)
    const tick = status === "queued"
      ? Effect.map(runIngestJob("pdf", "ingest"), (claimed) => Number(claimed))
      : processQueuedIngestJobs()
    expect((await t.exec(twice(tick))).sort()).toEqual([0, 1])
    expect(await t.exec(runIngestJob("pdf", "ingest"))).toBe(false)
    expect(t.storage.reads).toBe(1)
    expect(t.row("SELECT status FROM ingest_jobs")).toEqual({ status: "completed" })
    expect(t.row("SELECT status FROM pdf_uploads")).toEqual({ status: "ready" })
    expect(t.rows(`SELECT json_extract(metadata, '$.page') AS page, content, embedding IS NULL AS omitted
      FROM document_chunks WHERE doc_id = 'pdf' AND source = 'teacher_pdf' ORDER BY page`))
      .toEqual(pages.map((content, i) => ({ page: i + 1, content, omitted: 1 })))
  })

  const brokenPage = async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText(pageText(1))
    const missing = pdf.addPage()
    await pdf.flush()
    pdf.context.delete(missing.ref)
    return Buffer.from(await pdf.save())
  }

  it.each([["a scanned PDF", () => pdfWithPages([""])], ["an unreadable later page", brokenPage]])(
    "fails %s and stores no chunks",
    async (_, make) => {
      const t = setup()
      t.queueIngest(await make())
      expect(await t.outcome(runIngestJob("pdf", "ingest"))).toBe("IngestJobError")
      expect(t.row("SELECT status, error_message FROM pdf_uploads")).toEqual({
        status: "failed",
        error_message: "PDF hasil scan belum didukung"
      })
      expect(t.row("SELECT status FROM ingest_jobs")).toEqual({ status: "failed" })
      expect(t.rows("SELECT id FROM document_chunks")).toHaveLength(0)
    }
  )

  it("ingests one upload at a time inside the request and leaves an overlapping one queued", async () => {
    const t = setup()
    const uploads = await Promise.all([uploadNow(t), uploadNow(t)])
    expect(uploads.map((upload) => upload.status).sort()).toEqual(["processing", "ready"])
    expect(await t.exec(processQueuedIngestJobs())).toBe(1)
    const { id, status } = await uploadNow(t)
    expect(status).toBe("ready")
    expect(await t.exec(processQueuedIngestJobs())).toBe(0)
    expect(t.storage.reads).toBe(1)
    await t.exec(loadReadyPdfUpload("teacher", id))
    expect(t.rows("SELECT id FROM ingest_jobs")).toHaveLength(3)
  })
})

describe("corpus import", () => {
  const index = (text: string, grade = 5) => indexCorpusSubjectGrade("matematika", grade, text)
  const chunks = (t: Jobs, grade = 5) =>
    t.store.prepare("SELECT content FROM document_chunks WHERE doc_id = ?").pluck().all(`corpus:matematika:${grade}`)

  it.each(["node", "d1"] as const)("keeps one copy during concurrent imports on %s", async (driver) => {
    const t = setup(driver)
    await t.exec(index("other", 4))
    await t.exec(twice(index("x".repeat(14_000))))
    expect(chunks(t)).toHaveLength(11)
    await t.exec(twice(index("replacement")))
    expect(chunks(t)).toEqual(["replacement"])
    expect(chunks(t, 4)).toEqual(["other"])
  })

  it("replaces over 100 chunks within the D1 bind limit and keeps the old ones when a batch fails", async () => {
    const t = setup()
    expect((await t.exec(index("materi ".repeat(20_000)))).chunkCount).toBeGreaterThan(100)
    const second = await t.exec(index("baru ".repeat(10_000)))
    const kept = chunks(t)
    expect(kept).toHaveLength(second.chunkCount)
    expect(kept.every((content) => String(content).includes("baru"))).toBe(true)
    expect((await t.exec(index("baru ".repeat(10_000)))).indexed).toBe(false)
    t.store.exec(`CREATE TRIGGER fail_insert BEFORE INSERT ON document_chunks
      WHEN json_extract(NEW.metadata, '$.chunkIndex') = 17 BEGIN SELECT RAISE(ABORT, 'fault'); END`)
    await expect(t.exec(index("lama ".repeat(10_000)))).rejects.toThrow()
    expect(chunks(t)).toEqual(kept)
  })
})
