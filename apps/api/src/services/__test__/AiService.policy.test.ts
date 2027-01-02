import { Effect, Either, Stream } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { AiGenerationError } from "../../errors"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import { createModelLayersFromResolved, resolveOpenAiLayerConfig } from "../../lib/effect-ai/layers"
import { AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import { createAiService } from "../AiService"

const question = { ...makeFakeQuestionShape(1), cognitive_level: "C2", figure: null }
const input = { system: "s", user: "u" }
let bodies: Array<Record<string, any>> = []
let signals: Array<AbortSignal | null | undefined> = []
let warnings: Array<string> = []

function ok(value: unknown): Response {
  const text = typeof value === "string" ? value : JSON.stringify(value)
  return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }] })
}

function fail(status: number, message = "nope"): Response {
  return Response.json({ error: { message } }, { status })
}

function serve(...replies: Array<Response | "hang">) {
  vi.stubGlobal("fetch", (_url: unknown, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)))
    signals.push(init.signal)
    const reply = replies.shift() ?? fail(418)
    if (reply !== "hang") return Promise.resolve(reply)
    return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
  })
}

function service(env: Record<string, string> = {}) {
  const config = resolveOpenAiLayerConfig({ OPENAI_API_KEY: "k", OPENAI_BASE_URL: "https://proxy.example/v1", ...env })
  return createAiService({ layers: createModelLayersFromResolved(config), provider: "openai", retryBaseMs: 1 })
}

async function failure<A>(effect: Effect.Effect<A, AiGenerationError>) {
  const result = await Effect.runPromise(Effect.either(effect))
  if (Either.isRight(result)) throw new Error("expected failure")
  return result.left
}

beforeEach(() => {
  bodies = []
  signals = []
  warnings = []
  vi.spyOn(console, "warn").mockImplementation((line) => void warnings.push(String(line)))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it("sends the strict wire schema and maps the reply to domain questions", async () => {
  serve(ok({ questions: [question] }))
  const raw = await Effect.runPromise(service().generateRaw(input))
  const branch = bodies[0]!["text"].format.schema.properties.questions.items.anyOf[0]
  expect(branch.required).toContain("cognitive_level")
  expect(JSON.parse(raw)).toEqual([{ ...makeFakeQuestionShape(1), cognitive_level: "C2" }])
})

it("keeps valid items when one structured item is invalid", async () => {
  serve(ok({ questions: [question, { ...question, number: 2, correct_answer: "z" }] }))
  expect(JSON.parse(await Effect.runPromise(service().generateRaw(input)))).toHaveLength(2)
  expect(bodies).toHaveLength(1)
})

it.each([401, 403, 404])("fails fast on HTTP %i", async (status) => {
  serve(fail(status), ok([question]))
  await failure(service().generateRaw(input))
  serve(fail(status), ok([]))
  await failure(service().validateCurriculum({ ...input, expectedCount: 1 }))
  expect(bodies).toHaveLength(2)
})

it("retries transient errors on the structured path", async () => {
  serve(fail(429), fail(503), ok({ questions: [question] }))
  await Effect.runPromise(service().generateRaw(input))
  expect(bodies.map((body) => body["text"] !== undefined)).toEqual([true, true, true])
})

it("gives up after bounded transient retries", async () => {
  serve(fail(500), fail(500), fail(500), fail(500))
  await failure(service().generateRaw(input))
  expect(bodies).toHaveLength(3)
})

it.each([
  ["schema rejection", () => fail(400, "Invalid schema for response_format 'exam_questions'"), "schema_rejected"],
  ["undecodable output", () => ok("not json"), "decode_failed"]
])("falls back to plain text after %s and records why", async (_label, reply, reason) => {
  serve(reply(), ok({ questions: [question] }))
  const result = await Effect.runPromise(service().generate({ ...input, expectedCount: 1 }))
  expect(result).toHaveLength(1)
  expect(bodies[1]!["text"]).toBeUndefined()
  expect(warnings.join("\n")).toContain(reason)
})

it("accepts the wrapped validation shape on fallback", async () => {
  serve(fail(400, "Invalid schema"), ok({ items: [{ number: 1, status: "valid", reason: "ok" }] }))
  expect(await Effect.runPromise(service().validateCurriculum({ ...input, expectedCount: 1 }))).toHaveLength(1)
})

it("aborts a stalled call and reports the timeout message", async () => {
  vi.stubEnv("AI_TIMEOUT_MS", "20")
  const ai = service()
  serve("hang", "hang", "hang", "hang", "hang", "hang")
  const errors = [
    await failure(ai.generateRaw(input)),
    await failure(ai.generateRaw({ ...input, plainText: true })),
    await failure(ai.generate({ ...input, expectedCount: 1 })),
    await failure(ai.validateCurriculum({ ...input, expectedCount: 1 })),
    await failure(ai.generateDiscussion(input)),
    await failure(Stream.runCollect(ai.streamDiscussion(input)))
  ]
  expect(errors.map((error) => error.cause)).toEqual(Array(6).fill(AI_TIMEOUT_MESSAGE))
  expect(signals.every((signal) => signal?.aborted === true)).toBe(true)
})

it("applies optional per-operation reasoning effort and output caps", async () => {
  const ai = service({
    AI_REASONING_EFFORT_GENERATE: "low",
    AI_MAX_TOKENS_GENERATE: "1234",
    AI_REASONING_EFFORT_VALIDATION: "medium",
    AI_MAX_TOKENS_VALIDATION: "999"
  })
  serve(ok({ questions: [question] }), ok({ items: [{ number: 1, status: "valid", reason: "ok" }] }), ok("text"))
  await Effect.runPromise(ai.generateRaw(input))
  await Effect.runPromise(ai.validateCurriculum({ ...input, expectedCount: 1 }))
  await Effect.runPromise(ai.generateDiscussion(input))
  expect(bodies.map((body) => [body["reasoning"]?.effort, body["max_output_tokens"]])).toEqual([
    ["low", 1234],
    ["medium", 999],
    [undefined, 16000]
  ])
})
