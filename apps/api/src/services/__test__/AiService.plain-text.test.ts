import { Effect } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { createDefaultAiService } from "../AiService"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("makes one model call without a JSON schema for plain text", async () => {
  vi.stubEnv("AI_PROVIDER", "openai")
  vi.stubEnv("OPENAI_API_KEY", "sk-test")
  vi.stubEnv("OPENAI_BASE_URL", "https://proxy.example/v1")
  vi.stubEnv("AI_MODEL", "draw-model")
  const requests: Array<Record<string, unknown>> = []
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(JSON.parse(await new Response(init?.body ?? null).text()) as Record<string, unknown>)
    return new Response(JSON.stringify({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "<svg></svg>" }] }]
    }))
  })

  const draw = createDefaultAiService().generatePlainText?.({ system: "sys", user: "gambar pohon" })
  expect(draw).toBeDefined()
  expect(await Effect.runPromise(draw ?? Effect.succeed(""))).toBe("<svg></svg>")
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ model: "draw-model" })
  expect(requests[0]).not.toHaveProperty("text")
})

it("keeps plain text generation on the MiniMax proxy", () => {
  vi.stubEnv("AI_PROVIDER", "minimax")
  vi.stubEnv("MINIMAX_API_KEY", "minimax-test")
  vi.stubEnv("MINIMAX_ANTHROPIC_BASE_URL", "https://api.minimax.io/anthropic")
  expect(createDefaultAiService().generatePlainText).toBeTypeOf("function")
})
