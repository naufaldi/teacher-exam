import type { GenerateExamInput } from "@teacher-exam/shared"
import { Effect, Layer, Stream } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeExamReply } from "../../__test__/fake-exam-ai"
import { decodeOtlp, type ExportedSpan, openAiReply } from "../../__test__/fixtures/otlp"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { processQueuedGenerationJobs } from "../../jobs/generation-worker"
import { generateExam } from "../../lib/ai-generate"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import { promptVersion } from "../../lib/ai-provenance"
import { flushAiTraces, openTrace, withTraceFlush } from "../../lib/ai-tracing"
import { buildHttpApiTestApp } from "../../routes/__test__/http-api-setup"
import { createDefaultAiService } from "../../services/AiService"
import { CurriculumService } from "../services/curriculum-service"
import { ObjectStorage } from "../services/object-storage"
import { SoalImageModel, SoalImageModelLive, TEST_GPT_IMAGE_PNG } from "../services/soal-image-model"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

const SECRETS = ["teacher-secret-id", "rahasia@example.invalid", "TopikRahasia", "KonteksRahasia", "ContohRahasia"]
const OUTPUT = "KeluaranRahasia"
const MATERIAL = "MateriRahasia"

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
const valid = () => openAiReply(JSON.stringify({ questions: questions() }))

let fixture: SqliteD1Fixture
let exported: Array<{ headers: Headers; body: string }>
let replies: Array<(body: string) => Response>
let exporter: () => Promise<Response>

const curriculumLayer = Layer.succeed(CurriculumService, {
  getText: () => Effect.succeed(`${MATERIAL} `.repeat(20)),
  listBabTopics: () => Effect.succeed([]),
  resetCache: () => Effect.void
})

function run<A, E, R>(effect: Effect.Effect<A, E, R>): Promise<A> {
  const layer = Layer.mergeAll(
    fixture.layer,
    curriculumLayer,
    Layer.succeed(ObjectStorage, {
      getObject: () => Effect.succeed(Buffer.from("")),
      requireObject: () => Effect.void,
      putObject: () => Effect.void,
      deleteObject: () => Effect.void
    })
  )
  return Effect.runPromise(effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E>)
}

const service = () => createDefaultAiService()
const generate = (extra: Partial<GenerateExamInput> = {}) =>
  run(generateExam("teacher-secret-id", { ...input, ...extra }, service()))

async function spans(): Promise<Array<ExportedSpan>> {
  await flushAiTraces()
  return exported.flatMap((call) => decodeOtlp(call.body))
}
const modelSpans = (all: Array<ExportedSpan>) =>
  all.filter((s) => s.attrs["langfuse.observation.type"] === "generation")

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  fixture.store.exec(
    "INSERT INTO user (id,name,email,username) VALUES ('teacher-secret-id','T','rahasia@example.invalid','secret')"
  )
  exported = []
  replies = []
  exporter = async () => new Response("{}")
  vi.stubEnv("AI_PROVIDER", "openai")
  vi.stubEnv("OPENAI_API_KEY", "sk-test")
  vi.stubEnv("OPENAI_BASE_URL", "https://ai.test/v1")
  vi.stubEnv("AI_MODEL", "gpt-6-luna")
  vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-test")
  vi.stubEnv("LANGFUSE_SECRET_KEY", "sk-lf-test")
  vi.stubEnv("LANGFUSE_BASE_URL", "https://lf.test/")
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    const target = String(url)
    if (target === "https://lf.test/api/public/otel/v1/traces") {
      exported.push({ headers: new Headers(init.headers), body: String(init.body) })
      return exporter()
    }
    const reply = replies.length > 1 ? replies.shift() : replies[0]
    if (reply === undefined) throw new Error(`unexpected fetch ${target}`)
    return reply(String(init?.body))
  })
})

afterEach(() => {
  fixture.close()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function expectOneTrace(all: Array<ExportedSpan>, root: string): ExportedSpan {
  const roots = all.filter((s) => s.parentSpanId === undefined)
  expect(roots.map((s) => s.name)).toEqual([root])
  expect(new Set(all.map((s) => s.traceId)).size).toBe(1)
  return roots[0]!
}

describe("AI tracing", () => {
  it("exports one trace for a direct generation with retrieval, attempts and parsing", async () => {
    replies = [() => openAiReply("not json"), () => openAiReply("still not json"), valid]
    expect((await generate())._tag).toBe("success")

    const all = await spans()
    const root = expectOneTrace(all, "exam.generate")
    expect(exported[0]!.headers.get("authorization")).toBe(`Basic ${btoa("pk-test:sk-lf-test")}`)
    expect(root.attrs).toMatchObject({
      subject: "bahasa_indonesia",
      grade: 6,
      exam_type: "formatif",
      source_mode: "default",
      mode: "direct",
      outcome: "success",
      "langfuse.version": promptVersion()
    })
    expect(all.find((s) => s.name === "retrieval")?.attrs).toMatchObject({
      "langfuse.observation.type": "retriever",
      status: "low_relevance",
      topics: 1,
      low_relevance_topics: 1,
      steps: expect.any(String)
    })
    const parses = all.filter((s) => s.name === "parse")
    expect(parses.at(-1)!.attrs).toMatchObject({ valid: 5, invalid: 0 })

    const calls = modelSpans(all)
    expect(calls.slice(0, 3).map((s) => s.attrs["attempt"])).toEqual([1, 1, 2])
    expect(calls.slice(0, 3).map((s) => s.attrs["fallback_reason"])).toEqual([undefined, "invalid_output", undefined])
    expect(calls[0]!.error).toBe(true)
    expect(calls[2]!.attrs).toMatchObject({
      operation: "exam.generate",
      "gen_ai.request.model": "gpt-6-luna",
      "gen_ai.usage.input_tokens": 1000,
      "gen_ai.usage.output_tokens": 500,
      "gen_ai.usage.cache_read.input_tokens": 400,
      "gen_ai.usage.reasoning.output_tokens": 200,
      "gen_ai.response.finish_reasons": "stop",
      subject: "bahasa_indonesia"
    })
    expect(JSON.parse(String(calls[2]!.attrs["langfuse.observation.usage_details"]))).toEqual({
      input: 600,
      input_cached_tokens: 400,
      output: 300,
      output_reasoning_tokens: 200,
      total: 1500
    })
    expect(JSON.parse(String(calls[2]!.attrs["langfuse.observation.cost_details"])).total).toBeCloseTo(0.000314, 9)
    expect(all.some((s) => s.name === "db.query")).toBe(false)
  })

  it("marks repair rounds and records quality scores", async () => {
    replies = [() => openAiReply(JSON.stringify({ questions: questions(3) })), valid]
    expect((await generate())._tag).toBe("success")
    const all = await spans()
    expect(expectOneTrace(all, "exam.generate").attrs).toMatchObject({ repair_rounds: 1, parts: 1 })
    const calls = modelSpans(all)
    expect(calls.map((s) => [s.attrs["attempt"], s.attrs["stage"], s.attrs["requested"]])).toEqual([
      [1, "generate", 5],
      [2, "repair", 2]
    ])
    const quality = all.find((s) => s.name === "quality")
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
    replies = [(body) => {
      const user = JSON.parse(body).input[1].content
      seed += 100
      return openAiReply(
        JSON.stringify({ questions: fakeExamReply(typeof user === "string" ? user : user[0].text, seed) })
      )
    }]
    expect((await generate({ totalSoal: 20 }))._tag).toBe("success")
    const all = await spans()
    expect(expectOneTrace(all, "exam.generate").attrs).toMatchObject({ parts: 2, repair_rounds: 0 })
    expect(modelSpans(all).map((s) => [s.attrs["attempt"], s.attrs["part"]]).sort()).toEqual([[1, 1], [2, 2]])
  })

  it("traces the answer-key check as an evaluator", async () => {
    replies = [valid, () => openAiReply(JSON.stringify({ answers: [{ number: 1, answer: "b" }] }))]
    expect((await generate({ answerKeyCheck: "always" }))._tag).toBe("success")
    const all = await spans()
    expect(expectOneTrace(all, "exam.generate").attrs["answer_key_check"]).toBe("always")
    const check = all.find((s) => s.name === "answer_key_check")
    expect(check).toMatchObject({
      error: false,
      attrs: { "langfuse.observation.type": "evaluator", checked: 5, solved: 1, mismatches: 1 }
    })
    const call = modelSpans(all)[1]!
    expect(call.parentSpanId).toBe(check!.spanId)
    expect(call.attrs["stage"]).toBe("answer_key_check")
    expect(all.find((s) => s.name === "quality")?.attrs["answer_key_mismatch"]).toBe(0.8)

    exported = []
    replies = [valid, () => new Response("", { status: 401 })]
    expect((await generate({ answerKeyCheck: "sampled" }))._tag).toBe("success")
    const failed = await spans()
    expect(failed.find((s) => s.name === "answer_key_check")).toMatchObject({
      error: true,
      attrs: { error_kind: "http_401" }
    })
    expect(failed.find((s) => s.name === "quality")?.attrs["answer_key_mismatch"]).toBeUndefined()
  })

  it("records transient retries and expired deadlines", async () => {
    replies = [() => new Response("", { status: 503 }), valid]
    expect((await generate())._tag).toBe("success")
    expect(modelSpans(await spans()).map((s) => [s.attrs["attempt"], s.attrs["fallback_reason"]])).toEqual([
      [1, undefined],
      [1, "http_503"]
    ])

    exported = []
    vi.stubEnv("AI_TIMEOUT_MS", "20")
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
      if (String(url).startsWith("https://lf.test")) {
        exported.push({ headers: new Headers(init.headers), body: String(init.body) })
        return new Response("{}")
      }
      return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))
    })
    expect((await generate())._tag).toBe("ai_error")
    expect(modelSpans(await spans())[0]).toMatchObject({ error: true, attrs: { error_kind: "timeout" } })

    exported = []
    vi.stubEnv("AI_TIMEOUT_MS", "5000")
    vi.stubEnv("AI_GENERATION_BUDGET_MS", "300")
    expect((await generate())._tag).toBe("ai_error")
    expect(modelSpans(await spans())[0]).toMatchObject({ error: true, attrs: { error_kind: "timeout" } })
  }, 15_000)

  it("exports one trace for a queued generation", async () => {
    replies = [valid]
    expect((await generate({ asyncJob: true }))._tag).toBe("accepted")
    await run(processQueuedGenerationJobs(service()))
    const all = await spans()
    expect(expectOneTrace(all, "exam.generate").attrs["mode"]).toBe("queued")
    expect(all.map((s) => s.name)).toEqual(
      expect.arrayContaining(["exam.generate", "model.generateObject", "parse", "retrieval"])
    )
  })

  it("records failed and truncated calls without leaking content", async () => {
    replies = [() => new Response(OUTPUT, { status: 401 }), () => openAiReply(OUTPUT, "incomplete")]
    expect((await generate())._tag).toBe("ai_error")
    const failed = await spans()
    expect(expectOneTrace(failed, "exam.generate")).toMatchObject({ error: true, attrs: { failure_stage: "ai" } })
    expect(modelSpans(failed)[0]).toMatchObject({ error: true, attrs: { error_kind: "http_401" } })

    exported = []
    replies = [() => openAiReply(OUTPUT, "incomplete")]
    await Effect.runPromise(Effect.exit(service().generateRaw({ system: "s", user: "u" })))
    expect(modelSpans(await spans())[0]).toMatchObject({
      error: true,
      attrs: {
        error_kind: "truncated",
        "gen_ai.response.finish_reasons": "length",
        "gen_ai.usage.output_tokens": 500
      }
    })
    const dump = exported.map((call) => call.body).join("")
    for (const secret of [...SECRETS, OUTPUT, MATERIAL]) expect(dump).not.toContain(secret)
  })

  it("keeps content out of successful traces", async () => {
    replies = [() => openAiReply(`{"questions": "${OUTPUT}"}`), () => openAiReply(JSON.stringify(questions())), valid]
    expect((await generate())._tag).toBe("success")
    await spans()
    const dump = exported.map((call) => call.body).join("")
    expect(dump).toContain("exam.generate")
    for (const secret of [...SECRETS, OUTPUT, MATERIAL]) expect(dump).not.toContain(secret)
  })

  it("adds the trace id to [ai] logs", async () => {
    vi.stubEnv("AI_LOG", "1")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined)
    replies = [valid]
    await generate()
    const root = expectOneTrace(await spans(), "exam.generate")
    const logs = [...info.mock.calls, ...warn.mock.calls]
      .map((call) => String(call[0]))
      .filter((line) => line.startsWith("[ai] "))
      .map((line) => JSON.parse(line.slice(5)) as { scope: string; traceId?: string })
    expect(logs.map((log) => log.scope)).toEqual(
      expect.arrayContaining(["ai.languageModel.generateObject", "api.ai.generate"])
    )
    for (const log of logs) expect(log.traceId).toBe(root.traceId)
  })

  it("traces regeneration, validation, SVG drawing and streamed discussion", async () => {
    replies = [valid]
    await generate()
    await flushAiTraces()
    exported = []
    const exam = fixture.store.prepare("SELECT id FROM exams").pluck().get() as string
    const question = fixture.store.prepare("SELECT id FROM questions LIMIT 1").pluck().get() as string
    const app = buildHttpApiTestApp({
      userId: "teacher-secret-id",
      dbLayer: fixture.layer,
      aiService: service(),
      curriculumLayer
    })
    const post = (path: string, body: unknown = {}) =>
      app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    try {
      replies = [() => openAiReply(JSON.stringify({ questions: questions(1) }))]
      expect(
        (await post(`/api/questions/${question}/regenerate`, { hint: "KonteksRahasia", direction: "wrong_key" }))
          .status
      ).toBe(200)
      const replacement = await spans()
      expect(expectOneTrace(replacement, "question.regenerate").attrs).toMatchObject({
        subject: "bahasa_indonesia",
        grade: 6,
        direction: "wrong_key",
        question_type: "mcq_single",
        grounding: "default"
      })
      expect(replacement.map((s) => s.name)).toEqual(expect.arrayContaining(["retrieval", "quality"]))
      expect(exported[0]!.body).not.toContain("KonteksRahasia")

      exported = []
      expect((await post(`/api/questions/${question}/regenerate`, { type: "true_false" })).status).toBeGreaterThan(400)
      expect(expectOneTrace(await spans(), "question.regenerate").error).toBe(true)

      exported = []
      replies = [() =>
        openAiReply(JSON.stringify({
          items: questions().map((q) => ({ number: q.number, status: "valid", reason: "ok" }))
        }))]
      expect((await post(`/api/exams/${exam}/validate-curriculum`)).status).toBe(200)
      const validation = await spans()
      expect(expectOneTrace(validation, "exam.validate").attrs["langfuse.observation.type"]).toBe("evaluator")
      expect(modelSpans(validation).length).toBeGreaterThan(0)
      expect(validation.map((s) => s.name)).toContain("retrieval")

      exported = []
      const events = [
        { type: "response.output_text.delta", delta: OUTPUT },
        {
          type: "response.completed",
          response: { status: "completed", usage: { input_tokens: 30, output_tokens: 20, total_tokens: 50 } }
        }
      ]
      replies = [() => openAiReply(`<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/></svg>`)]
      expect((await post(`/api/questions/${question}/image`, { route: "svg" })).status).toBe(200)
      const drawing = await spans()
      expectOneTrace(drawing, "question.image")
      expect(modelSpans(drawing).map((s) => s.name)).toEqual(["model.generateText"])

      exported = []
      replies = [() => openAiReply(OUTPUT)]
      expect((await post(`/api/questions/${question}/image`, { route: "svg" })).status).toBe(502)
      expect(expectOneTrace(await spans(), "question.image").error).toBe(true)

      exported = []
      fixture.store.exec("UPDATE exams SET status = 'final'")
      replies = [() => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""))]
      const deferred: Array<Promise<unknown>> = []
      const streamed = await withTraceFlush(
        () => post(`/api/exams/${exam}/discussion`),
        (promise) => deferred.push(promise)
      )
      expect(deferred).toHaveLength(1)
      expect(await streamed.text()).toContain("event: done")
      await Promise.all(deferred)
      const discussion = await spans()
      expect(expectOneTrace(discussion, "exam.discussion")).toMatchObject({
        error: false,
        attrs: { subject: "bahasa_indonesia", grade: 6, questions_count: 5, replaces: false }
      })
      expect(modelSpans(discussion)[0]!.attrs["gen_ai.usage.output_tokens"]).toBe(20)
      expect(exported[0]!.body).not.toContain(OUTPUT)

      exported = []
      replies = [() => new Response("", { status: 503 })]
      expect(await (await post(`/api/exams/${exam}/discussion?replace=true`)).text()).toContain("event: error")
      expect(expectOneTrace(await spans(), "exam.discussion")).toMatchObject({
        error: true,
        attrs: { replaces: true }
      })
    } finally {
      await app.dispose()
    }
  })

  it("traces image generation", async () => {
    replies = [() =>
      Response.json({
        data: [{ b64_json: TEST_GPT_IMAGE_PNG }],
        usage: { input_tokens: 10, output_tokens: 200, total_tokens: 210 }
      })]
    await Effect.runPromise(
      Effect.flatMap(SoalImageModel, (model) => model.generateImage(OUTPUT)).pipe(Effect.provide(SoalImageModelLive))
    )
    const all = await spans()
    expectOneTrace(all, "question.image")
    expect(modelSpans(all)[0]!.attrs["gen_ai.usage.output_tokens"]).toBe(200)
    expect(exported[0]!.body).not.toContain(OUTPUT)
  })

  it("hands the export to waitUntil and marks failed streams", async () => {
    replies = [() => new Response("", { status: 503 })]
    const deferred: Array<Promise<unknown>> = []
    await withTraceFlush(
      async () => {
        const trace = openTrace("exam.discussion", {})
        void Effect.runPromise(
          Effect.exit(trace(Stream.runDrain(service().streamDiscussion({ system: "s", user: "u" }))))
        )
      },
      (promise) => deferred.push(promise)
    )
    expect(deferred).toHaveLength(1)
    await Promise.all(deferred)
    const all = decodeOtlp(exported[0]!.body)
    expect(expectOneTrace(all, "exam.discussion").error).toBe(true)
    expect(modelSpans(all)[0]!.attrs["error_kind"]).toBe("http_503")
  })

  it("exports nothing when not configured", async () => {
    vi.stubEnv("LANGFUSE_SECRET_KEY", "")
    replies = [valid]
    expect((await generate())._tag).toBe("success")
    expect(await spans()).toEqual([])
  })

  it("neither fails nor delays generation when the exporter is down", async () => {
    let release = () => {}
    exporter = () =>
      new Promise((_, reject) => {
        release = () => reject(new Error("down"))
      })
    replies = [valid]
    expect((await generate())._tag).toBe("success")
    expect(exported).toHaveLength(1)
    release()
    await expect(flushAiTraces()).resolves.toBeUndefined()
  })
})
