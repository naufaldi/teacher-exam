import { Effect, Layer } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { CurriculumService } from "../../api/services/curriculum-service"
import { ObjectStorage } from "../../api/services/object-storage"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import type { AiService } from "../../services/AiService"
import { startBackgroundWorkers } from "../poll-workers"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const fixtures: Array<SqliteD1Fixture> = []
const stops: Array<() => void> = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  for (const fixture of fixtures.splice(0)) fixture.close()
})

const generated = JSON.stringify(Array.from({ length: 5 }, (_, i) => makeFakeQuestionShape(i + 1)))

function enqueue(fixture: SqliteD1Fixture, count: number) {
  for (let i = 0; i < count; i++) {
    fixture.store.prepare(
      "INSERT INTO exams (id,user_id,title,subject,grade,difficulty) VALUES (?,'teacher','Synthetic','bahasa_indonesia',6,'sedang')"
    ).run("exam-" + i)
    fixture.store.prepare(
      "INSERT INTO generation_jobs (id,exam_id,questions_target,input_json,created_at) VALUES (?,?,5,?,?)"
    ).run(
      "job-" + i,
      "exam-" + i,
      JSON.stringify({
        userId: "teacher",
        subject: "bahasa_indonesia",
        grade: 6,
        difficulty: "sedang",
        topics: ["Teks Narasi"],
        reviewMode: "fast",
        examType: "formatif",
        totalSoal: 5
      }),
      i
    )
  }
}

it("keeps a generation backlog within the worker cap and still finishes every queued sheet", async () => {
  const fixture = makeSqliteD1Fixture()
  fixtures.push(fixture)
  enqueue(fixture, 12)
  let inFlight = 0
  let peak = 0
  const releases: Array<() => void> = []
  const aiService = {
    generateRaw: () =>
      Effect.async<string>((resume) => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        releases.push(() => {
          inFlight -= 1
          resume(Effect.succeed(generated))
        })
      })
  } as unknown as AiService
  const layer = Layer.mergeAll(
    fixture.layer,
    Layer.succeed(CurriculumService, {
      getText: () => Effect.succeed("Teks Narasi"),
      listBabTopics: () => Effect.succeed([]),
      resetCache: () => Effect.void
    }),
    Layer.succeed(ObjectStorage, {
      getObject: () => Effect.die("unused"),
      requireObject: () => Effect.void,
      putObject: () => Effect.void,
      deleteObject: () => Effect.void
    })
  )

  stops.push(startBackgroundWorkers({ layer, aiService, intervalMs: 5 }))
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(peak).toBeLessThanOrEqual(4)
  expect(peak).toBeGreaterThan(0)

  const done = () =>
    fixture.store.prepare("SELECT count(*) AS n FROM generation_jobs WHERE status = 'completed'").get() as { n: number }
  for (let round = 0; round < 200 && done().n < 12; round++) {
    for (const release of releases.splice(0)) release()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(inFlight).toBeLessThanOrEqual(4)
  }
  expect(done().n).toBe(12)
  expect(peak).toBeLessThanOrEqual(4)
})
