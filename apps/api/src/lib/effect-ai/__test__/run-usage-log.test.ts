import { Effect, Schema } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { buildOpenAiModelLayers } from "../layers"
import { buildPrompt } from "../prompt"
import { runGenerateObject } from "../run"

const PROMPT_MARKER = "prompt sintetis rahasia"
const OUTPUT_MARKER = "soal sintetis keluaran"

const originalFetch = globalThis.fetch
const originalAiLog = process.env["AI_LOG"]

beforeEach(() => {
  process.env["AI_LOG"] = "1"
})

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalAiLog === undefined) delete process.env["AI_LOG"]
  else process.env["AI_LOG"] = originalAiLog
  vi.restoreAllMocks()
})

function respondWith(usage: Record<string, unknown>) {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: "completed",
        output: [{
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify({ questions: [OUTPUT_MARKER] }) }]
        }],
        usage
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as typeof fetch
}

async function generateStructured() {
  const layers = buildOpenAiModelLayers({
    provider: "openai",
    apiKey: "sk-test",
    apiUrl: "https://proxy.example/v1",
    model: "gpt-6-luna",
    pdfModel: "gpt-6-luna",
    discussionModel: "gpt-6-luna",
    maxTokens: 100,
    discussionMaxTokens: 50,
    validationMaxTokens: 40
  })
  return Effect.runPromise(runGenerateObject({
    modelLayer: layers.text,
    prompt: buildPrompt({ system: PROMPT_MARKER, user: PROMPT_MARKER }),
    model: "gpt-6-luna",
    logEvent: "ai.languageModel.generateObject",
    errorContext: { provider: "openai" },
    schema: Schema.Struct({ questions: Schema.Array(Schema.String) }),
    objectName: "exam_questions"
  }))
}

function aiLines(spy: { mock: { calls: Array<Array<unknown>> } }) {
  return spy.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("[ai] "))
}

it("logs per-call token usage, including cached input tokens, for a successful structured generation", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => undefined)
  respondWith({
    input_tokens: 3000,
    input_tokens_details: { cached_tokens: 2048 },
    output_tokens: 20,
    total_tokens: 3020
  })

  const value = await generateStructured()

  expect(value).toEqual({ questions: [OUTPUT_MARKER] })
  const lines = aiLines(info)
  expect(lines).toHaveLength(1)
  const logged = JSON.parse(lines[0]!.slice("[ai] ".length)) as Record<string, unknown>
  expect(logged).toMatchObject({
    scope: "ai.languageModel.generateObject",
    model: "gpt-6-luna",
    finishReason: "stop",
    usage: { inputTokens: 3000, outputTokens: 20, totalTokens: 3020, cachedInputTokens: 2048 }
  })
  expect(lines[0]).not.toContain(PROMPT_MARKER)
  expect(lines[0]).not.toContain(OUTPUT_MARKER)
})

it("omits cached input tokens when the provider does not report them", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => undefined)
  respondWith({ input_tokens: 900, output_tokens: 10, total_tokens: 910 })

  await generateStructured()

  const logged = JSON.parse(aiLines(info)[0]!.slice("[ai] ".length)) as { usage: Record<string, unknown> }
  expect(logged.usage).toEqual({ inputTokens: 900, outputTokens: 10, totalTokens: 910 })
})
