import type { GenerateExamInput } from "@teacher-exam/shared"
import { Effect, Layer } from "effect"
import { beforeEach, expect, it, vi } from "vitest"
import { fakeExamReply } from "../../__test__/fake-exam-ai"
import { decodeOtlp, type ExportedSpan, openAiReply } from "../../__test__/fixtures/otlp"
import { createTestApp, type TestApp } from "../../__test__/sqlite-test-app"
import { processQueuedGenerationJobs } from "../../jobs/generation-worker"
import { generateExam } from "../../lib/ai-generate"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import { promptVersion } from "../../lib/ai-provenance"
import { flushAiTraces, withTraceFlush } from "../../lib/ai-tracing"
import {
  captureLogs,
  completed,
  delta,
  resetFakesAfterEach,
  sse,
  stubEnv
} from "../../lib/effect-ai/__test__/fake-provider"
import { createDefaultAiService } from "../../services/AiService"
import { CurriculumService } from "../services/curriculum-service"
import { MemoryObjectStorageLive } from "../services/object-storage-memory"
import { SoalImageModel, SoalImageModelLive, TEST_GPT_IMAGE_PNG } from "../services/soal-image-model"

const TEACHER = "teacher-secret-id"
const OUTPUT = "KeluaranRahasia"
const MATERIAL = "MateriRahasia"
const SECRETS = [
  TEACHER,
  "rahasia@example.invalid",
  "TopikRahasia",
  "KonteksRahasia",
  "ContohRahasia",
  OUTPUT,
  MATERIAL
]

const input = {
  subject: "bahasa_indonesia",
  grade: 6,
  difficulty: "sedang",
  topics: ["TopikRahasia"],
  reviewMode: "fast",
  examType: "formatif",
  totalSoal: 5,
  classContext: "KonteksRahasia",
  exampleQuestions: "ContohRahasia"
} as unknown as GenerateExamInput

const questions = (count = 5) =>
  Array.from({ length: count }, (_, i) => ({
    ...makeFakeQuestionShape(i + 1),
    text: `${OUTPUT} ${i + 1}`,
    cognitive_level: "C2"
  }))
const json = (value: unknown) => () => openAiReply(JSON.stringify(value))
const valid = json({ questions: questions() })
const status = (code: number) => () => new Response(OUTPUT, { status: code })

let app: TestApp
let exported: Array<{ headers: Headers; body: string }>
let replies: Array<(body: string, init: RequestInit) => Response | Promise<Response>>
let exporter: () => Promise<Response>

const curriculumLayer = Layer.succeed(CurriculumService, {
  getText: () => Effect.succeed(`${MATERIAL} `.repeat(20)),
  listBabTopics: () => Effect.succeed([]),
  resetCache: () => Effect.void
})

const run = <A, E, R>(effect: Effect.Effect<A, E, R>): Promise<A> =>
  Effect.runPromise(
    effect.pipe(Effect.provide(Layer.mergeAll(app.dbLayer, curriculumLayer, MemoryObjectStorageLive))) as Effect.Effect<
      A,
      E
    >
  )
const generate = async (extra: Partial<GenerateExamInput> = {}) =>
  (await run(generateExam(TEACHER, { ...input, ...extra }, createDefaultAiService())))._tag
const post = (path: string, body: unknown = {}) => app.post(path, body, { as: TEACHER })

/** Flushes and returns the spans exported since the last call, after checking that no content leaked. */
async function spans(): Promise<Array<ExportedSpan>> {
  await flushAiTraces()
  const bodies = exported.map((call) => call.body)
  exported = []
  for (const secret of SECRETS) expect(bodies.join("")).not.toContain(secret)
  return bodies.flatMap((body) => decodeOtlp(body))
}
const modelSpans = (all: Array<ExportedSpan>) =>
  all.filter((s) => s.attrs["langfuse.observation.type"] === "generation")
const named = (all: Array<ExportedSpan>, name: string) => all.find((s) => s.name === name)
const names = (all: Array<ExportedSpan>) => all.map((s) => s.name)
const attempts = (all: Array<ExportedSpan>, ...keys: Array<string>) =>
  modelSpans(all).map((s) => ["attempt", ...keys].map((key) => s.attrs[key]))

function rootOf(all: Array<ExportedSpan>, root: string): ExportedSpan {
  const roots = all.filter((s) => s.parentSpanId === undefined)
  expect(names(roots)).toEqual([root])
  expect(new Set(all.map((s) => s.traceId)).size).toBe(1)
  return roots[0]!
}

resetFakesAfterEach()
beforeEach(() => {
  exported = []
  replies = [valid]
  exporter = async () => new Response("{}")
  stubEnv({
    AI_PROVIDER: "openai",
    OPENAI_API_KEY: "sk-test",
    OPENAI_BASE_URL: "https://ai.test/v1",
    AI_MODEL: "gpt-6-luna",
    LANGFUSE_PUBLIC_KEY: "pk-test",
    LANGFUSE_SECRET_KEY: "sk-lf-test",
    LANGFUSE_BASE_URL: "https://lf.test/"
  })
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    if (String(url) === "https://lf.test/api/public/otel/v1/traces") {
      exported.push({ headers: new Headers(init.headers), body: String(init.body) })
      return exporter()
    }
    const reply = replies.length > 1 ? replies.shift() : replies[0]
    return reply!(String(init?.body), init)
  })
  app = createTestApp({ driver: "d1", aiService: createDefaultAiService(), curriculumLayer })
  app.seed.user({ id: TEACHER, email: "rahasia@example.invalid" })
})

it("exports one trace for a direct generation with retrieval, attempts and parsing", async () => {
  replies = [() => openAiReply(`{"questions": "${OUTPUT}"}`), () => openAiReply(JSON.stringify(questions())), valid]
  expect(await generate()).toBe("success")
  expect(exported[0]!.headers.get("authorization")).toBe(`Basic ${btoa("pk-test:sk-lf-test")}`)

  const all = await spans()
  expect(rootOf(all, "exam.generate").attrs).toMatchObject({
    subject: "bahasa_indonesia",
    grade: 6,
    exam_type: "formatif",
    source_mode: "default",
    mode: "direct",
    outcome: "success",
    "langfuse.version": promptVersion()
  })
  expect(named(all, "retrieval")?.attrs).toMatchObject({
    "langfuse.observation.type": "retriever",
    status: "low_relevance",
    topics: 1,
    low_relevance_topics: 1,
    steps: expect.any(String)
  })
  expect(all.filter((s) => s.name === "parse").at(-1)!.attrs).toMatchObject({ valid: 5, invalid: 0 })
  expect(names(all)).not.toContain("db.query")

  const calls = modelSpans(all)
  expect(calls[0]!.error).toBe(true)
  expect(attempts(all, "fallback_reason")[1]).toEqual([1, "invalid_output"])
  const attrs = calls.at(-1)!.attrs
  expect(attrs).toMatchObject({
    operation: "exam.generate",
    "gen_ai.request.model": "gpt-6-luna",
    "gen_ai.usage.input_tokens": 1000,
    "gen_ai.usage.output_tokens": 500,
    "gen_ai.usage.cache_read.input_tokens": 400,
    "gen_ai.usage.reasoning.output_tokens": 200,
    "gen_ai.response.finish_reasons": "stop",
    subject: "bahasa_indonesia"
  })
  expect(JSON.parse(String(attrs["langfuse.observation.usage_details"]))).toEqual({
    input: 600,
    input_cached_tokens: 400,
    output: 300,
    output_reasoning_tokens: 200,
    total: 1500
  })
  expect(JSON.parse(String(attrs["langfuse.observation.cost_details"])).total).toBeCloseTo(0.000314, 9)
})

it("marks repair rounds and records quality scores", async () => {
  replies = [() => openAiReply("not json"), () => openAiReply("still not json"), valid]
  expect(await generate()).toBe("success")
  expect(attempts(await spans(), "fallback_reason").slice(0, 3)).toEqual([
    [1, undefined],
    [1, "invalid_output"],
    [2, undefined]
  ])

  replies = [json({ questions: questions(3) }), valid]
  expect(await generate()).toBe("success")
  const all = await spans()
  expect(rootOf(all, "exam.generate").attrs).toMatchObject({ repair_rounds: 1, parts: 1 })
  expect(attempts(all, "stage", "requested")).toEqual([[1, "generate", 5], [2, "repair", 2]])
  const quality = named(all, "quality")
  expect(quality?.attrs).toMatchObject({
    "langfuse.observation.type": "evaluator",
    overall: expect.any(Number),
    near_duplicate: expect.any(Number)
  })
  expect(quality?.attrs["answer_key_mismatch"]).toBeUndefined()
})

it("keeps each parallel part's attempts apart", async () => {
  vi.stubEnv("AI_PARALLEL_GENERATION", "1")
  let seed = 0
  replies = [(body) => json({ questions: fakeExamReply(JSON.parse(body).input[1].content[0].text, seed += 100) })()]
  expect(await generate({ totalSoal: 20 })).toBe("success")
  const all = await spans()
  expect(rootOf(all, "exam.generate").attrs).toMatchObject({ parts: 2, repair_rounds: 0 })
  expect(attempts(all, "part").sort()).toEqual([[1, 1], [2, 2]])
})

it("traces the answer-key check as an evaluator", async () => {
  replies = [valid, json({ answers: [{ number: 1, answer: "b" }] })]
  expect(await generate({ answerKeyCheck: "always" })).toBe("success")
  const all = await spans()
  expect(rootOf(all, "exam.generate").attrs["answer_key_check"]).toBe("always")
  const check = named(all, "answer_key_check")
  expect(check).toMatchObject({
    error: false,
    attrs: { "langfuse.observation.type": "evaluator", checked: 5, solved: 1, mismatches: 1 }
  })
  expect(modelSpans(all)[1]).toMatchObject({ parentSpanId: check!.spanId, attrs: { stage: "answer_key_check" } })
  expect(named(all, "quality")?.attrs["answer_key_mismatch"]).toBe(0.8)

  replies = [valid, status(401)]
  expect(await generate({ answerKeyCheck: "sampled" })).toBe("success")
  const failed = await spans()
  expect(named(failed, "answer_key_check")).toMatchObject({ error: true, attrs: { error_kind: "http_401" } })
  expect(named(failed, "quality")?.attrs["answer_key_mismatch"]).toBeUndefined()
})

it("records transient retries and expired deadlines", async () => {
  replies = [status(503), valid]
  expect(await generate()).toBe("success")
  expect(attempts(await spans(), "fallback_reason")).toEqual([[1, undefined], [1, "http_503"]])

  replies = [
    (_, init) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))
  ]
  for (const env of [{ AI_TIMEOUT_MS: "20" }, { AI_TIMEOUT_MS: "5000", AI_GENERATION_BUDGET_MS: "300" }]) {
    stubEnv(env)
    expect(await generate()).toBe("ai_error")
    expect(modelSpans(await spans())[0]).toMatchObject({ error: true, attrs: { error_kind: "timeout" } })
  }
}, 15_000)

it("exports one trace for a queued generation", async () => {
  expect(await generate({ asyncJob: true })).toBe("accepted")
  await run(processQueuedGenerationJobs(createDefaultAiService()))
  const all = await spans()
  expect(rootOf(all, "exam.generate").attrs["mode"]).toBe("queued")
  expect(names(all)).toEqual(expect.arrayContaining(["model.generateObject", "parse", "retrieval"]))
})

it("records failed and truncated calls without leaking content", async () => {
  replies = [status(401)]
  expect(await generate()).toBe("ai_error")
  const failed = await spans()
  expect(rootOf(failed, "exam.generate")).toMatchObject({ error: true, attrs: { failure_stage: "ai" } })
  expect(modelSpans(failed)[0]).toMatchObject({ error: true, attrs: { error_kind: "http_401" } })

  replies = [() => openAiReply(OUTPUT, "incomplete")]
  await Effect.runPromiseExit(createDefaultAiService().generateRaw({ system: "s", user: "u" }))
  expect(modelSpans(await spans())[0]).toMatchObject({
    error: true,
    attrs: { error_kind: "truncated", "gen_ai.response.finish_reasons": "length", "gen_ai.usage.output_tokens": 500 }
  })
})

it("adds the trace id to [ai] logs", async () => {
  vi.stubEnv("AI_LOG", "1")
  const [info, warn] = [captureLogs("info"), captureLogs("warn")]
  await generate()
  const root = rootOf(await spans(), "exam.generate")
  const logs = [...info.events(), ...warn.events()]
  expect(logs.map((log) => log.scope)).toEqual(
    expect.arrayContaining(["ai.languageModel.generateObject", "api.ai.generate"])
  )
  for (const log of logs) expect(log.traceId).toBe(root.traceId)
})

it("traces regeneration, validation, SVG drawing and streamed discussion", async () => {
  await generate()
  await spans()
  const exam = app.row("SELECT id FROM exams").id
  const question = app.row("SELECT id FROM questions LIMIT 1").id

  replies = [json({ questions: questions(1) })]
  expect((await post(`/questions/${question}/regenerate`, { hint: "KonteksRahasia", direction: "wrong_key" })).status)
    .toBe(200)
  const replacement = await spans()
  expect(rootOf(replacement, "question.regenerate").attrs).toMatchObject({
    subject: "bahasa_indonesia",
    grade: 6,
    direction: "wrong_key",
    question_type: "mcq_single",
    grounding: "default"
  })
  expect(names(replacement)).toEqual(expect.arrayContaining(["retrieval", "quality"]))
  expect((await post(`/questions/${question}/regenerate`, { type: "true_false" })).status).toBeGreaterThan(400)
  expect(rootOf(await spans(), "question.regenerate").error).toBe(true)

  replies = [json({ items: questions().map((q) => ({ number: q.number, status: "valid", reason: "ok" })) })]
  expect((await post(`/exams/${exam}/validate-curriculum`)).status).toBe(200)
  const validation = await spans()
  expect(rootOf(validation, "exam.validate").attrs["langfuse.observation.type"]).toBe("evaluator")
  expect(modelSpans(validation).length).toBeGreaterThan(0)
  expect(names(validation)).toContain("retrieval")

  replies = [() => openAiReply(`<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/></svg>`)]
  expect((await post(`/questions/${question}/image`, { route: "svg" })).status).toBe(200)
  const drawing = await spans()
  rootOf(drawing, "question.image")
  expect(names(modelSpans(drawing))).toEqual(["model.generateText"])
  replies = [() => openAiReply(OUTPUT)]
  expect((await post(`/questions/${question}/image`, { route: "svg" })).status).toBe(502)
  expect(rootOf(await spans(), "question.image").error).toBe(true)

  app.store.exec("UPDATE exams SET status = 'final'")
  const usage = { input_tokens: 30, output_tokens: 20, total_tokens: 50 }
  replies = [() => sse(delta(OUTPUT), completed({ status: "completed", usage }))]
  const deferred: Array<Promise<unknown>> = []
  const streamed = await withTraceFlush(
    () => app.raw("POST", `/exams/${exam}/discussion`, {}, { as: TEACHER }),
    (promise) => deferred.push(promise)
  )
  expect(deferred).toHaveLength(1)
  expect(await streamed.text()).toContain("event: done")
  await Promise.all(deferred)
  expect(exported).toHaveLength(1)
  const discussion = await spans()
  expect(rootOf(discussion, "exam.discussion")).toMatchObject({
    error: false,
    attrs: { subject: "bahasa_indonesia", grade: 6, questions_count: 5, replaces: false }
  })
  expect(modelSpans(discussion)[0]!.attrs["gen_ai.usage.output_tokens"]).toBe(20)

  replies = [status(503)]
  expect((await post(`/exams/${exam}/discussion?replace=true`)).body).toContain("event: error")
  const failed = await spans()
  expect(rootOf(failed, "exam.discussion")).toMatchObject({ error: true, attrs: { replaces: true } })
  expect(modelSpans(failed)[0]!.attrs["error_kind"]).toBe("http_503")
})

it("traces image generation", async () => {
  replies = [
    () => Response.json({ data: [{ b64_json: TEST_GPT_IMAGE_PNG }], usage: { input_tokens: 10, output_tokens: 200 } })
  ]
  await Effect.runPromise(
    Effect.flatMap(SoalImageModel, (model) => model.generateImage(OUTPUT)).pipe(Effect.provide(SoalImageModelLive))
  )
  const all = await spans()
  rootOf(all, "question.image")
  expect(modelSpans(all)[0]!.attrs["gen_ai.usage.output_tokens"]).toBe(200)
})

it("stays silent when unconfigured and never blocks generation when the exporter is down", async () => {
  vi.stubEnv("LANGFUSE_SECRET_KEY", "")
  expect(await generate()).toBe("success")
  expect(await spans()).toEqual([])

  vi.stubEnv("LANGFUSE_SECRET_KEY", "sk-lf-test")
  let release = () => {}
  exporter = () => new Promise((_, reject) => (release = () => reject(new Error("down"))))
  expect(await generate()).toBe("success")
  expect(exported).toHaveLength(1)
  release()
  await expect(flushAiTraces()).resolves.toBeUndefined()
})
