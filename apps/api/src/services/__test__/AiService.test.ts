import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeQuestion } from "../../__test__/fake-exam-ai"
import { AiGenerationError } from "../../errors"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import {
  anthropicOk,
  captureLogs,
  collect,
  completed,
  delta,
  fail,
  failure,
  input,
  ok,
  openAiService,
  resetFakesAfterEach,
  run,
  serve,
  sse,
  stubEnv
} from "../../lib/effect-ai/__test__/fake-provider"
import { createModelLayersFromResolved, resolveAnthropicLayerConfig } from "../../lib/effect-ai/layers"
import { getPromptSystemContent, getPromptUserFileParts, getPromptUserText } from "../../lib/effect-ai/prompt"
import { AI_CREDIT_MESSAGE, AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import { createFakeModelLayersFromText } from "../../lib/effect-ai/test-utils"
import { type AiService, createAiService, createDefaultAiService } from "../AiService"

resetFakesAfterEach()

const question = makeFakeQuestionShape(1)
const batch = { questions: [question] }
const items = [{ number: 1, status: "valid", reason: "Sesuai CP." }]
const pdfBytes = Buffer.from("%PDF-1.4 fake")
const one = { ...input, expectedCount: 1 }
const plain = { ...input, plainText: true }

const fakeService = (text: unknown, options?: Parameters<typeof createFakeModelLayersFromText>[1]) => {
  const fake = createFakeModelLayersFromText(typeof text === "string" ? text : JSON.stringify(text), options)
  return { ai: createAiService({ layers: fake.layers }), calls: fake.calls }
}

const anthropicService = () =>
  createAiService({
    layers: createModelLayersFromResolved(resolveAnthropicLayerConfig({ ANTHROPIC_API_KEY: "k" })),
    provider: "anthropic",
    retryBaseMs: 1
  })

describe("AiService", () => {
  it("routes each operation to its own model layer and keeps system, user and PDF apart", async () => {
    const slots = {
      text: createFakeModelLayersFromText(JSON.stringify([question])),
      pdf: createFakeModelLayersFromText(JSON.stringify([question])),
      validation: createFakeModelLayersFromText(JSON.stringify(items)),
      discussion: createFakeModelLayersFromText("", { streamChunks: ["## 1.", " Pembahasan"] })
    }
    const ai = createAiService({
      layers: {
        text: slots.text.layers.text,
        pdf: slots.pdf.layers.pdf,
        validation: slots.validation.layers.validation,
        discussion: slots.discussion.layers.discussion
      },
      model: "main",
      pdfModel: "pdf"
    })
    expect(await run(ai.generate(one))).toEqual([question])
    await run(ai.generate({ ...one, pdfBytes }))
    expect(await run(ai.validateCurriculum(one))).toEqual(items)
    expect(await run(collect(ai.streamDiscussion(input)))).toEqual(["## 1.", " Pembahasan"])

    for (const { calls } of Object.values(slots)) {
      expect(calls).toHaveLength(1)
      expect(getPromptSystemContent(calls[0]!.prompt)).toBe(input.system)
      expect(getPromptUserText(calls[0]!.prompt)).toBe(input.user)
    }
    expect(getPromptUserFileParts(slots.text.calls[0]!.prompt)).toEqual([])
    expect(getPromptUserFileParts(slots.pdf.calls[0]!.prompt)).toMatchObject([
      { mediaType: "application/pdf", fileName: "materi.pdf" }
    ])
  })

  it("decodes mixed question types, fenced output and malformed figures", async () => {
    const mixed = (["mcq_single", "mcq_multi", "true_false"] as const).map((jenis, i) =>
      fakeQuestion({ nomor: i + 1, jenis, kesulitan: "sedang", topik: "T" }, i)
    )
    const figure = { type: "pentagon", side: 5 }
    const fenced = "```json\n" + JSON.stringify([{ ...mixed[0], figure }, ...mixed.slice(1)]) + "\n```"
    const result = await run(fakeService(fenced).ai.generate({ ...input, expectedCount: 3 }))
    expect(result.map((q) => q._tag)).toEqual(["mcq_single", "mcq_multi", "true_false"])
    expect(result[0]?.figure).toEqual(figure)
  })

  const { correct_answer: _, ...choices } = question as Extract<typeof question, { _tag: "mcq_single" }>
  it.each<[string, unknown, (ai: AiService) => any, string]>([
    ["non-JSON output", "not json", (ai) => ai.generate(one), ""],
    ["an invalid key", [{ ...question, correct_answer: "z" }], (ai) => ai.generate(one), ""],
    ["one mcq_multi key", [{ ...choices, _tag: "mcq_multi", correct_answers: ["a"] }], (ai) => ai.generate(one), ""],
    ["an unknown type", [{ ...question, _tag: "essay" }], (ai) => ai.generate(one), ""],
    [
      "too few questions",
      [question],
      (ai) => ai.generate({ ...input, expectedCount: 2 }),
      "Expected 2 questions, got 1"
    ],
    [
      "too few verdicts",
      items,
      (ai) => ai.validateCurriculum({ ...input, expectedCount: 2 }),
      "Expected 2 validation items, got 1"
    ],
    ["non-JSON verdicts", "not json", (ai) => ai.validateCurriculum(one), "non-JSON"],
    ["invalid verdicts", [{ number: 1 }], (ai) => ai.validateCurriculum(one), "failed schema validation"],
    ["empty text", "", (ai) => ai.generateRaw(plain), "no text block"]
  ])("fails with AiGenerationError on %s", async (_label, reply, call, message) => {
    captureLogs("warn")
    const error = await failure<unknown, AiGenerationError>(call(fakeService(reply).ai))
    expect(error).toBeInstanceOf(AiGenerationError)
    expect(String(error.cause)).toContain(message)
  })
})

describe("AiService provider policy", () => {
  let warnings: ReturnType<typeof captureLogs>
  beforeEach(() => {
    warnings = captureLogs("warn")
  })

  it("sends the strict wire schema and keeps every item for per-item validation", async () => {
    const sent = serve(ok({ questions: [{ ...question, cognitive_level: "C2", figure: null }, { number: 2 }] }))
    const raw = await run(openAiService().generateRaw(input))
    expect(sent).toHaveLength(1)
    expect(sent[0]!.body.text.format).toMatchObject({ type: "json_schema", name: "exam_questions", strict: true })
    expect(sent[0]!.body.text.format.schema.properties.questions.items.anyOf[0].required).toContain("cognitive_level")
    expect(JSON.parse(raw)).toEqual([{ ...question, cognitive_level: "C2" }, { number: 2 }])
  })

  it("makes one call without a schema for plain text", async () => {
    const sent = serve(ok("<svg></svg>"))
    expect(await run(openAiService({ AI_MODEL: "draw-model" }).generatePlainText!(input))).toBe("<svg></svg>")
    expect(sent).toHaveLength(1)
    expect(sent[0]!.body.model).toBe("draw-model")
    expect(sent[0]!.body).not.toHaveProperty("text")
  })

  it.each([401, 403, 404])("fails fast on HTTP %i without exposing the body", async (status) => {
    const sent = serve(() => fail(status, "server-only-marker"))
    const ai = openAiService()
    const error = await failure(ai.generateRaw(input))
    await failure(ai.validateCurriculum(one))
    expect(sent).toHaveLength(2)
    expect(error.cause).toContain(String(status))
    expect(error.cause).not.toContain("server-only-marker")
  })

  it("retries transient errors on the structured path, at most twice", async () => {
    const sent = serve(fail(429), fail(503), ok(batch), fail(500), fail(500), fail(500), ok(batch))
    const ai = openAiService()
    await run(ai.generateRaw(input))
    expect(sent.map((r) => r.body.text !== undefined)).toEqual([true, true, true])
    expect((await failure(ai.generateRaw(input))).kind).toBe("transient")
    expect(sent).toHaveLength(6)
  })

  it.each([
    ["schema_rejected", () => fail(400, "Invalid schema for response_format 'exam_questions'")],
    ["decode_failed", () => ok("not json")],
    ["decode_failed", () => ok({ questions: [{ number: 1 }] })]
  ])("falls back to plain text after %s and records why", async (reason, reply) => {
    const sent = serve(reply(), ok(batch))
    expect(await run(openAiService().generate(one))).toHaveLength(1)
    expect(sent[1]!.body.text).toBeUndefined()
    expect(warnings.events()).toContainEqual(
      expect.objectContaining({ scope: "ai.structured.fallback", objectName: "exam_questions", reason })
    )
  })

  it("falls back for raw generation and validation, accepting the wrapped validation shape", async () => {
    serve(fail(400), ok("raw text"), fail(400), ok({ items }))
    const ai = openAiService()
    expect(await run(ai.generateRaw(input))).toBe("raw text")
    expect(await run(ai.validateCurriculum(one))).toEqual(items)
  })

  it("logs the model of the failed parse and reports truncated output", async () => {
    serve(() => ok("not json"))
    await failure(openAiService().generate(one))
    expect(warnings.events()).toContainEqual(
      expect.objectContaining({ scope: "ai.generate.parse", model: "gpt-6-luna" })
    )

    serve(ok("partial", { status: "incomplete" }))
    expect((await failure(openAiService().generateRaw(plain))).cause).toMatch(/incomplete.*length/)
  })

  it("adds provider and host to connection errors", async () => {
    serve(new Error("Connection error."))
    expect((await failure(openAiService().generate(one))).cause).toBe(
      "Connection error. (provider=openai, host=proxy.example)"
    )
  })

  it("applies the same policy to Anthropic-compatible providers", async () => {
    const ai = anthropicService()
    const sent = serve(() => anthropicOk(batch))
    expect(await run(ai.generate(one))).toEqual([question])
    expect(sent[0]!.body.tools[0].name).toBe("exam_questions")

    serve(fail(404))
    expect(String((await failure(ai.generateRaw(input))).cause)).toContain("[HTTP 404]")
    serve(fail(400, "Your credit balance is too low"))
    expect(await failure(ai.generateRaw(input))).toMatchObject({ cause: AI_CREDIT_MESSAGE, kind: "fatal" })
    serve(anthropicOk("x", "max_tokens"))
    expect((await failure(ai.generateRaw(plain))).cause).toMatch(/incomplete.*length/)
  })

  it("aborts stalled calls and reports the timeout message", async () => {
    vi.stubEnv("AI_TIMEOUT_MS", "20")
    const ai = openAiService()
    const sent = serve(...Array.from({ length: 6 }, () => "hang" as const))
    const errors = await Promise.all([
      failure(ai.generateRaw(input)),
      failure(ai.generateRaw(plain)),
      failure(ai.generate(one)),
      failure(ai.validateCurriculum(one)),
      failure(ai.generatePlainText!(input)),
      failure(collect(ai.streamDiscussion(input)))
    ])
    expect(errors.map((error) => error.cause)).toEqual(Array(6).fill(AI_TIMEOUT_MESSAGE))
    expect(sent.map((r) => r.signal?.aborted)).toEqual(Array(6).fill(true))
  })

  it("applies per-operation models, reasoning effort and output caps", async () => {
    const ai = openAiService({
      AI_MODEL: "main",
      AI_DISCUSSION_MODEL: "small",
      AI_REASONING_EFFORT_GENERATE: "low",
      AI_MAX_TOKENS_GENERATE: "1234",
      AI_REASONING_EFFORT_VALIDATION: "medium",
      AI_MAX_TOKENS_VALIDATION: "999"
    })
    const sent = serve(ok(batch), ok({ items }), ok("keys"), sse(delta("hi"), completed()))
    await run(ai.generateRaw(input))
    await run(ai.validateCurriculum(one))
    await run(ai.generateRaw({ ...plain, operation: "validation" }))
    await run(collect(ai.streamDiscussion(input)))
    expect(sent.map(({ body }) => [body.model, body.reasoning?.effort, body.max_output_tokens])).toEqual([
      ["main", "low", 1234],
      ["small", "medium", 999],
      ["small", "medium", 999],
      ["small", undefined, 16000]
    ])
  })
})

describe("createDefaultAiService", () => {
  it.each([
    ["anthropic", "ANTHROPIC_API_KEY", /ANTHROPIC_API_KEY is required/],
    ["minimax", "MINIMAX_API_KEY", /MINIMAX_API_KEY is required/],
    ["openai", "OPENAI_API_KEY", /OPENAI_API_KEY is required/],
    ["bogus", "OPENAI_API_KEY", /must be "anthropic", "minimax", or "openai"/]
  ])("refuses %s without %s", (provider, key, message) => {
    stubEnv({ AI_PROVIDER: provider, [key]: "" })
    expect(() => createDefaultAiService()).toThrow(message)
  })

  it("builds the Anthropic service", async () => {
    stubEnv({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" })
    const sent = serve(anthropicOk("hi"))
    expect(await run(createDefaultAiService().generateRaw(plain))).toBe("hi")
    expect(sent[0]).toMatchObject({
      url: expect.stringContaining("api.anthropic.com"),
      body: { model: "claude-opus-4-5" }
    })
  })

  it("keeps text on MiniMax and hands PDFs to Anthropic", async () => {
    stubEnv({ AI_PROVIDER: "minimax", MINIMAX_API_KEY: "k", MINIMAX_ANTHROPIC_BASE_URL: "https://mm.test" })
    captureLogs("warn")
    const sent = serve(() => anthropicOk(batch))
    const ai = createDefaultAiService()
    await run(ai.generatePlainText!(input))
    await run(ai.generate(one))
    await run(ai.generate({ ...one, pdfBytes }))
    await run(ai.generateRaw({ ...input, pdfBytes }))
    await failure(ai.validateCurriculum(one))
    await run(collect(ai.streamDiscussion(input))).catch(() => undefined)
    const hosts = [...new Set(sent.map((r) => `${new URL(r.url).host} ${r.body.model}`))]
    expect(hosts).toEqual([
      "mm.test MiniMax-M2.7",
      "api.anthropic.com claude-opus-4-5",
      "mm.test MiniMax-M2.7-highspeed"
    ])
  })
})
