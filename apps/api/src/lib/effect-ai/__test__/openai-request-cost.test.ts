import { LanguageModel } from "@effect/ai"
import { Effect } from "effect"
import { afterEach, expect, it } from "vitest"
import { buildOpenAiModelLayers } from "../layers"
import { buildPrompt } from "../prompt"

const baseConfig = {
  provider: "openai" as const,
  apiKey: "sk-test",
  model: "gpt-6-luna",
  pdfModel: "gpt-6-luna",
  discussionModel: "gpt-6-luna",
  maxTokens: 100,
  discussionMaxTokens: 50,
  validationMaxTokens: 40
}

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

function capture(usage: Record<string, unknown> = { input_tokens: 3000, output_tokens: 20, total_tokens: 3020 }) {
  const bodies: Array<string> = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(String(init?.body))
    return new Response(
      JSON.stringify({
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
        usage
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )
  }) as typeof fetch
  return bodies
}

function generate(apiUrl: string, system: string, pdfBytes?: Buffer) {
  const layers = buildOpenAiModelLayers({ ...baseConfig, apiUrl })
  return Effect.runPromise(
    LanguageModel.generateText({
      prompt: buildPrompt({ system, user: "buat soal", ...(pdfBytes !== undefined ? { pdfBytes } : {}) })
    }).pipe(Effect.provide(layers.text))
  )
}

it("routes repeated prompts with the same instructions to one OpenAI prompt cache", async () => {
  const bodies = capture()
  await generate("https://api.openai.com/v1", "korpus kelas 5")
  await generate("https://api.openai.com/v1", "korpus kelas 5")
  await generate("https://api.openai.com/v1", "korpus kelas 6")
  const keys = bodies.map((body) => (JSON.parse(body) as Record<string, unknown>)["prompt_cache_key"])
  expect(typeof keys[0]).toBe("string")
  expect(keys[1]).toBe(keys[0])
  expect(keys[2]).not.toBe(keys[0])
})

it("sends no cache hint to OpenAI-compatible proxies", async () => {
  const bodies = capture()
  await generate("https://proxy.example/v1", "korpus kelas 5")
  expect(JSON.parse(bodies[0] ?? "{}")).not.toHaveProperty("prompt_cache_key")
})

it("reports provider-measured cached input tokens", async () => {
  capture({ input_tokens: 3000, input_tokens_details: { cached_tokens: 2048 }, output_tokens: 20, total_tokens: 3020 })
  const response = await generate("https://proxy.example/v1", "korpus kelas 5")
  expect(response.usage.inputTokens).toBe(3000)
  expect(response.usage.cachedInputTokens).toBe(2048)
})

it("sends the same PDF request body on every retry", async () => {
  const bodies = capture()
  const pdf = Buffer.from("%PDF-1.7 materi guru")
  await generate("https://proxy.example/v1", "korpus", pdf)
  await generate("https://proxy.example/v1", "korpus", pdf)
  expect(bodies[1]).toBe(bodies[0])
  expect(bodies[0]).toContain("data:application/pdf;base64," + Buffer.from("%PDF-1.7 materi guru").toString("base64"))
})
