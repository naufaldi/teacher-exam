import { Effect, Stream } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createDefaultAiService } from "../../../services/AiService"
import { completeOpenAiParts } from "../openai-responses"
import { probeOpenAiGenerate } from "../provider-http"

interface CapturedRequest {
  readonly url: string
  readonly payload: Record<string, unknown>
}

function captureRequests(): Array<CapturedRequest> {
  const requests: Array<CapturedRequest> = []
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const payload = JSON.parse(await new Response(init?.body ?? null).text()) as Record<string, unknown>
    requests.push({ url: String(input), payload })
    if (payload["stream"] === true) {
      const events = [
        { type: "response.output_text.delta", delta: "pembahasan" },
        { type: "response.completed", response: { status: "completed" } }
      ]
      return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { status: 200 })
    }
    return new Response(
      JSON.stringify({
        model: "gpt-6-luna",
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: "bukan json" }] }]
      }),
      { status: 200 }
    )
  })
  return requests
}

const prompt = { system: "sys", user: "buat soal" }
const pdfBytes = Buffer.from("%PDF-1.7 materi sintetis")

const flows: ReadonlyArray<readonly [name: string, requestCount: number, run: () => Promise<unknown>]> = [
  [
    "exam generation with its text fallback",
    2,
    () => Effect.runPromiseExit(createDefaultAiService().generate({ ...prompt, expectedCount: 1 }))
  ],
  [
    "PDF exam generation with its text fallback",
    2,
    () => Effect.runPromiseExit(createDefaultAiService().generate({ ...prompt, pdfBytes, expectedCount: 1 }))
  ],
  [
    "raw generation with its text fallback",
    2,
    () => Effect.runPromise(createDefaultAiService().generateRaw(prompt))
  ],
  [
    "curriculum validation with its text fallback",
    2,
    () => Effect.runPromiseExit(createDefaultAiService().validateCurriculum({ ...prompt, expectedCount: 1 }))
  ],
  ["discussion", 1, () => Effect.runPromise(createDefaultAiService().generateDiscussion(prompt))],
  [
    "streamed discussion",
    1,
    () => Effect.runPromise(Stream.runCollect(createDefaultAiService().streamDiscussion(prompt)))
  ],
  ["live health probe", 1, () => probeOpenAiGenerate(process.env, globalThis.fetch)]
]

describe("OpenAI response storage", () => {
  beforeEach(() => {
    vi.stubEnv("AI_PROVIDER", "openai")
    vi.stubEnv("OPENAI_API_KEY", "sk-test")
    vi.stubEnv("AI_MODEL", "gpt-6-luna")
    vi.stubEnv("AI_DISCUSSION_MODEL", "gpt-6-luna")
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it.each(flows)("turns storage off on the official endpoint for %s", async (_name, requestCount, run) => {
    vi.stubEnv("OPENAI_BASE_URL", "https://api.openai.com/v1")
    const requests = captureRequests()
    await run()
    expect(requests.map((request) => request.url)).toEqual(
      Array.from({ length: requestCount }, () => "https://api.openai.com/v1/responses")
    )
    expect(requests.map((request) => request.payload["store"])).toEqual(
      Array.from({ length: requestCount }, () => false)
    )
  })

  it.each(flows)("sends no storage setting to a custom endpoint for %s", async (_name, requestCount, run) => {
    vi.stubEnv("OPENAI_BASE_URL", "https://proxy.example/v1")
    const requests = captureRequests()
    await run()
    expect(requests).toHaveLength(requestCount)
    for (const request of requests) {
      expect(request.url).toBe("https://proxy.example/v1/responses")
      expect(request.payload).not.toHaveProperty("store")
    }
  })

  it.each([
    ["the default endpoint", undefined, true],
    ["a trailing slash", "https://api.openai.com/v1/", true],
    ["a look-alike host", "https://api.openai.com.proxy.example/v1", false],
    ["the official host only in the path", "https://proxy.example/api.openai.com/v1", false],
    ["a base URL that does not parse", "proxy", false]
  ])("decides by exact host for %s", async (_name, apiUrl, official) => {
    const requests = captureRequests()
    await completeOpenAiParts({
      apiKey: "sk-test",
      ...(apiUrl !== undefined ? { apiUrl } : {}),
      model: "gpt-6-luna",
      maxOutputTokens: 100,
      system: "s",
      userText: "u",
      files: []
    })
    expect(requests).toHaveLength(1)
    expect("store" in (requests[0]?.payload ?? {})).toBe(official)
  })
})
