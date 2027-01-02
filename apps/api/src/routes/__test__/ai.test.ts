import { exams, generationJobs, questions } from "@teacher-exam/db/schema"
import { Effect, Layer } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { TestCurriculumFailingLayer, TestCurriculumLayer } from "../../api/services/curriculum-service"
import { ObjectStorage } from "../../api/services/object-storage"
import { AiGenerationError } from "../../errors"
import { executeGenerateExam } from "../../lib/ai-generate"
import { AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import {
  createGenerationJob,
  failGenerationJob,
  listQueuedGenerationJobs,
  reclaimStaleRunningJobs
} from "../../lib/generation-job-service"
import { installFunnelSink, resetFunnelSink } from "../../lib/sentry"
import { BODY, clean, edited, generationApp, ok, type Reply } from "./ai-test-kit"

afterEach(() => {
  vi.unstubAllEnvs()
  resetFunnelSink()
})

const fail = (kind: "auth" | "transient" = "transient") => Effect.fail(new AiGenerationError({ cause: "down", kind }))
const without = (n: number) => edited((list, call) => call === 1 ? list.filter((q) => q.number !== n) : list)
const then = (first: Reply, later: Reply): Reply => (input, call) => (call === 1 ? first : later)(input, call)
const tally = (list: Array<any>, key: string) =>
  list.reduce((acc, item) => ({ ...acc, [item[key]]: (acc[item[key]] ?? 0) + 1 }), {})
const stored = (app: ReturnType<typeof generationApp>) => app.db.select().from(exams).all()
const dbError = (error: unknown) => ({ status: 500, body: { _tag: "ApiDatabaseError", error, code: "DATABASE_ERROR" } })

it("stores a draft exam with accepted questions and skips curriculum validation", async () => {
  const stages: Array<string> = []
  installFunnelSink({ dsn: undefined, append: (stage) => stages.push(stage), network() {} })
  const validateCurriculum = vi.fn()
  const app = generationApp(undefined, { ai: { validateCurriculum } })
  const input = { subject: "bahasa_indonesia", grade: 6, topics: ["Teks Narasi"], classContext: "Suka cerita" }
  const { body, status } = await app.generate({ ...input, totalSoal: undefined, exampleQuestions: "Contoh" })

  expect(status).toBe(201)
  const row = {
    ...input,
    userId: "teacher",
    title: "Bahasa Indonesia / Kelas 6 / Ulangan Harian / Teks Narasi",
    subjectLabel: null,
    difficulty: "campuran",
    reviewMode: "fast",
    status: "draft",
    examType: "formatif"
  }
  expect(body).toMatchObject({ ...row, id: stored(app)[0]!.id })
  expect(stored(app)).toMatchObject([{ ...row, sourceMode: "default", pdfUploadId: null, freeTopic: null }])
  expect(body).not.toHaveProperty("generationIncomplete")
  expect(body.questions).toHaveLength(20)
  expect(body.questions[0]).toMatchObject({ _tag: "mcq_single", number: 1, topic: "Teks Narasi" })
  expect(
    body.questions.every((q: any) =>
      q.status === "accepted" && q.validationStatus === null && q.cognitiveLevel === "C2"
    )
  ).toBe(true)
  expect(app.calls).toHaveLength(1)
  expect(app.calls[0]!.figures).toBe(false)
  expect(app.calls[0]!.system).toContain("mock curriculum text")
  expect(app.params()).toMatchObject({ jumlah_soal: 20, konteks_guru: "Suka cerita", contoh_soal: "Contoh" })
  expect(validateCurriculum).not.toHaveBeenCalled()
  expect(stages).toEqual(["generate"])
})

it.each([
  ["ipas", 5, "IPAS"],
  ["bahasa_inggris", 6, "Bahasa Inggris"]
])("generates a pending %s sheet for slow review", async (subject, grade, label) => {
  const app = generationApp()
  const { body } = await app.generate({ subject, grade, reviewMode: "slow", examType: undefined })
  expect(body).toMatchObject({ subject, examType: "formatif", title: expect.stringContaining(label) })
  expect(app.params().mata_pelajaran).toBe(label)
  expect(tally(body.questions, "status")).toEqual({ pending: 10 })
})

it.each([
  [{ examType: "latihan", totalSoal: undefined }, { mcq_single: 20 }],
  [{ examType: "sas", totalSoal: undefined, topics: ["Energi", "Gaya"] }, {
    mcq_single: 15,
    mcq_multi: 5,
    true_false: 5
  }],
  [{ examType: "sas", totalSoal: 30 }, { mcq_single: 18, mcq_multi: 6, true_false: 6 }],
  [{ composition: { mcqSingle: 4, mcqMulti: 3, trueFalse: 3 } }, { mcq_single: 4, mcq_multi: 3, true_false: 3 }]
])("resolves the composition for %j", async (input, mix) => {
  const app = generationApp()
  const { body } = await app.generate(input)
  expect(tally(body.questions, "_tag")).toEqual(mix)
  expect(app.params().composition_soal).toEqual({ mcq_single: 0, mcq_multi: 0, true_false: 0, ...mix })
})

it("persists complex questions in the payload within D1's bind limit", async () => {
  const app = generationApp(undefined, { driver: "d1" })
  const res = await app.generate({ composition: { mcqSingle: 8, mcqMulti: 1, trueFalse: 1 } })
  expect(res.status).toBe(201)
  expect(Math.max(...app.prepared.map((sql) => sql.split("?").length - 1))).toBeLessThanOrEqual(100)
  const rows = app.db.select().from(questions).orderBy(questions.number).all()
  expect(rows).toHaveLength(10)
  expect(rows[8]).toMatchObject({
    type: "mcq_multi",
    optionA: null,
    correctAnswer: null,
    payload: { options: expect.any(Object), correct: ["a", "c"] }
  })
  expect(res.body.questions[9].statements.map((s: any) => s.answer)).toEqual([true, false, true])
})

it("rejects anonymous callers and invalid requests before calling the AI", async () => {
  const app = generationApp()
  expect((await app.post("/ai/generate", BODY, { as: null })).status).toBe(401)
  for (const bad of [{ subject: "invalid-subject" }, { topics: undefined, topic: "Energi" }]) {
    expect((await app.generate(bad)).status).toBe(400)
  }
  const invalid: Array<[Record<string, unknown>, RegExp]> = [
    [{ subject: "bahasa_indonesia", grade: 4 }, /belum siap/],
    [{ composition: { mcqSingle: 10, mcqMulti: 10, trueFalse: 10 } }, /Composition sum/],
    [{ sourceMode: "combine" }, /PDF/],
    [{ sourceMode: "pdf_guru", subject: undefined, subjectLabel: "Seni Budaya" }, /PDF/],
    [{ sourceMode: "combine", asyncJob: true }, /PDF/]
  ]
  for (const [bad, details] of invalid) {
    expect(await app.generate(bad)).toMatchObject({
      status: 400,
      body: { _tag: "ApiValidationError400", error: "Validation failed", details: expect.stringMatching(details) }
    })
  }
  expect(app.calls).toHaveLength(0)
  expect(stored(app)).toEqual([])
})

it("stores nothing when the AI, the curriculum or the database fails", async () => {
  const down = generationApp(() => fail())
  expect(await down.generate()).toMatchObject({
    status: 502,
    body: { _tag: "ApiAiGenerationError", error: "AI generation failed", message: "down" }
  })
  const blind = generationApp(undefined, { curriculumLayer: TestCurriculumFailingLayer() })
  expect(await blind.generate()).toMatchObject(dbError("Curriculum lookup failed"))
  const broken = generationApp()
  broken.store.exec("CREATE TRIGGER stop BEFORE INSERT ON questions BEGIN SELECT RAISE(ABORT, 'no'); END")
  expect(await broken.generate()).toMatchObject(dbError(expect.any(String)))
  broken.store.exec("CREATE TRIGGER halt BEFORE INSERT ON exams BEGIN SELECT RAISE(ABORT, 'no'); END")
  expect(await broken.generate({ asyncJob: true })).toMatchObject(dbError(expect.any(String)))
  for (const app of [down, blind, broken]) expect(stored(app)).toEqual([])
})

it("queues an async job and completes it only under the current lease", async () => {
  const app = generationApp()
  const { body, status } = await app.generate({ asyncJob: true, classContext: "Kelas aktif" })
  expect(status).toBe(202)
  expect(app.calls).toHaveLength(0)
  expect(stored(app)).toMatchObject([{
    id: body.examId,
    userId: "teacher",
    subject: "ipas",
    grade: 5,
    topics: ["Energi"],
    status: "draft",
    examType: "formatif",
    classContext: "Kelas aktif",
    sourceMode: "default",
    pdfUploadId: null
  }])
  const job = () => app.db.select().from(generationJobs).get()!
  expect(job()).toMatchObject({
    id: body.jobId,
    status: "queued",
    questionsTarget: 10,
    inputJson: { userId: "teacher" }
  })
  expect(await app.run(createGenerationJob(body.examId, 10, {}))).toBe(body.jobId)
  const stream = `/exams/${body.examId}/generate-stream`
  expect((await app.get(stream, { as: "other" })).status).toBe(404)
  expect((await app.get(stream)).body).toMatchObject({ status: "queued", targetCount: 10, done: false })

  const startedAt = new Date(1000)
  app.db.update(generationJobs).set({ status: "running", startedAt }).run()
  const layers = Layer.merge(TestCurriculumLayer(), Layer.succeed(ObjectStorage, {} as never))
  const run = (lease: Date) =>
    app.run(
      executeGenerateExam("teacher", BODY as never, app.aiService, {
        examId: body.examId,
        lease: { jobId: body.jobId, startedAt: lease }
      }).pipe(Effect.provide(layers))
    )
  expect(await run(new Date(500))).toMatchObject({ _tag: "database_error" })
  expect(app.rows("SELECT id FROM questions")).toEqual([])
  expect(await run(startedAt)).toMatchObject({ _tag: "success", body: { id: body.examId } })
  expect(stored(app)).toHaveLength(1)
  expect(job()).toMatchObject({ status: "completed", questionsDone: 10 })
  expect((await app.get(stream)).body).toMatchObject({ status: "completed", questionsCount: 10, done: true })
})

it("requeues a stale job once, fails it the second time and dequeues oldest first (#212)", async () => {
  const app = createTestApp()
  const examId = app.seed.exam().id
  const stale = new Date("2020-01-01")
  app.seed.job({ id: "new", examId, createdAt: new Date(2000) })
  app.seed.job({ id: "old", examId, status: "running", startedAt: stale, questionsDone: 5, createdAt: new Date(1000) })
  const job = () => app.db.select().from(generationJobs).all().find((row) => row.id === "old")!
  const now = new Date("2024-01-01")

  expect(await app.run(reclaimStaleRunningJobs(60_000, now))).toBe(1)
  expect(job()).toMatchObject({ status: "queued", startedAt: null, inputJson: { reclaimCount: 1 } })
  expect((await app.run(listQueuedGenerationJobs(2))).map((row) => row.id)).toEqual(["old", "new"])

  app.store.prepare("UPDATE generation_jobs SET status = 'running', started_at = ? WHERE id = 'old'").run(
    stale.getTime()
  )
  expect(await app.run(failGenerationJob({ jobId: "old", startedAt: now }, "late", 0))).toBe(false)
  expect(await app.run(reclaimStaleRunningJobs(60_000, now))).toBe(1)
  expect(job()).toMatchObject({ status: "failed", error: "Worker timeout after retry", questionsDone: 5 })
  expect((await app.get(`/exams/${examId}/generate-stream`)).body).toMatchObject({ status: "queued" })
})

it("repairs only the missing question and keeps the valid ones", async () => {
  const app = generationApp(without(4))
  const { body } = await app.generate()
  expect(app.calls).toHaveLength(2)
  expect(app.params(1).jumlah_soal).toBe(1)
  expect(body.questions).toHaveLength(10)
  expect(body.questions[0].text).toContain("nomor 101 ")
  expect(body.questions[3].text).toContain("nomor 201 ")
})

it.each([
  ["unreadable replies", 3, without(10), () => Effect.succeed("not json"), "Soal tidak ada dalam output AI."],
  ["a failed call", 2, without(10), () => fail(), "Soal tidak ada dalam output AI."],
  [
    "an invalid item",
    2,
    edited((list) => [...list.slice(0, 9), { ...list[9], number: 99 }]),
    () => fail(),
    "number 99 out of range 1..10"
  ]
])("leaves a placeholder of the intended type after %s", async (_, calls, first, later, reason) => {
  const app = generationApp(then(first, later))
  const { body } = await app.generate({ composition: { mcqSingle: 8, mcqMulti: 0, trueFalse: 2 } })
  expect(app.calls).toHaveLength(calls)
  expect(body).toMatchObject({ generationIncomplete: true, failedQuestionNumbers: [10] })
  expect(body.questions[9]).toMatchObject({
    generationFailed: true,
    intendedType: "true_false",
    status: "pending",
    topic: "Energi",
    validationStatus: "needs_review",
    validationReason: reason
  })
})

it("aborts at the generation budget and keeps what finished", async () => {
  vi.stubEnv("AI_GENERATION_BUDGET_MS", "50")
  let aborted = false
  const hung = generationApp(() => Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => (aborted = true)))))
  expect(await hung.generate()).toMatchObject({ status: 502, body: { message: AI_TIMEOUT_MESSAGE } })
  expect(aborted).toBe(true)

  vi.stubEnv("AI_GENERATION_BUDGET_MS", "300")
  const partial = generationApp(then(without(2), () => Effect.never))
  expect((await partial.generate()).body.failedQuestionNumbers).toEqual([2])
})

it("merges parallel parts and retries only a transiently failed part", async () => {
  vi.stubEnv("AI_PARALLEL_GENERATION", "1")
  const big = { totalSoal: 20, topics: ["Energi", "Gaya"], composition: { mcqSingle: 12, mcqMulti: 4, trueFalse: 4 } }
  const app = generationApp(then(() => fail(), edited((list) => list)))
  const { body } = await app.generate(big)
  expect(app.calls).toHaveLength(3)
  expect(app.calls[2]!.user).toBe(app.calls[0]!.user)
  expect(body.questions.map((q: any) => q.number)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  expect(tally(body.questions, "_tag")).toEqual({ mcq_single: 12, mcq_multi: 4, true_false: 4 })
  expect(tally(body.questions, "topic")).toEqual({ Energi: 10, Gaya: 10 })
  expect(tally(body.questions, "difficulty").sedang).toBe(10)

  const denied = generationApp(() => fail("auth"))
  expect((await denied.generate(big)).status).toBe(502)
  expect(denied.calls.length).toBeLessThanOrEqual(2)
})

it("holds flawed questions for review and checks answer keys on request", async () => {
  const app = generationApp((input, call) => {
    if (input.plainText) return Effect.succeed(JSON.stringify({ answers: [{ number: 3, answer: "a" }] }))
    const list = clean(input, call)
    return ok([list[0], { ...list[0], number: 2 }, { ...list[2], correct_answer: "d" }, ...list.slice(3)])
  })
  const { body } = await app.generate({ answerKeyCheck: "always" })
  expect(app.calls).toHaveLength(2)
  expect(body.questions.slice(0, 3)).toMatchObject([
    { status: "accepted" },
    { status: "pending", validationStatus: "needs_review", qualityFindings: [{ code: "near_duplicate" }] },
    { status: "pending", qualityFindings: [{ code: "answer_key_mismatch" }] }
  ])
})

const line = {
  type: "number_line",
  min: 0,
  max: 10,
  step: 2,
  marks: [{ value: 5 }],
  measure: { kind: "value", index: 0 }
}
const firstWith = (patch: (call: number) => Record<string, unknown>) =>
  edited((list, call) => [
    { ...list[0], option_a: "5", option_b: "4", option_c: "6", option_d: "10", figure: line, ...patch(call) },
    ...list.slice(1)
  ])

it.each([
  ["keeps a repaired diagram", 2, (call: number) => ({ correct_answer: call === 1 ? "c" : "a" }), line, null],
  ["drops a diagram that stays wrong", 3, () => ({ correct_answer: "c" }), null, /Kunci tidak sesuai diagram/],
  ["drops an invalid diagram", 1, () => ({ figure: { type: "pentagon", side: 5 } }), null, /FigureSpec/]
])("%s", async (_, calls, patch, figure, reason) => {
  const app = generationApp(firstWith(patch))
  const [first] = (await app.generate()).body.questions
  expect(app.calls).toHaveLength(calls)
  expect(first).toMatchObject({
    figure,
    validationStatus: reason ? "needs_review" : null,
    validationReason: reason ? expect.stringMatching(reason) : null
  })
})

it("normalizes LaTeX and attaches fraction diagrams on a Matematika sheet", async () => {
  const keys = ["$\\frac{3}{4}$", "$\\frac{1}{2}$"]
  const app = generationApp(edited((list) =>
    list.map((q, i) => ({
      ...q,
      text: i < 2 ? "$Pecahan yang ditunjukkan daerah arsir pada gambar adalah ..." : `Hitung soal ${i}`,
      option_a: keys[i] ?? "12",
      option_b: "1/5",
      option_c: "1/8",
      option_d: "2/7",
      correct_answer: "a"
    }))
  ))
  const { body } = await app.generate({ subject: "matematika", grade: 4, topics: ["Bab 2 Pecahan"] })
  expect(app.calls[0]!.figures).toBe(true)
  expect(body.questions.filter((q: any) => q.figure)).toMatchObject([
    {
      number: 1,
      text: "Pecahan yang ditunjukkan daerah arsir pada gambar adalah ...",
      validationStatus: null,
      figure: { type: "fraction", denominator: 4, shaded: 3, measure: "value", form: "bar" }
    },
    { number: 2, figure: { type: "fraction", denominator: 2, shaded: 1, measure: "value", form: "circle" } }
  ])
})
