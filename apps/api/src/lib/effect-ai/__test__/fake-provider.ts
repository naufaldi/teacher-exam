import { Effect, Stream } from "effect"
import { afterEach, vi } from "vitest"
import { createAiService } from "../../../services/AiService"
import { createModelLayersFromResolved, resolveOpenAiLayerConfig } from "../layers"

export const OFFICIAL = "https://api.openai.com/v1"
export const PROXY = "https://proxy.example/v1"
export const input = { system: "sys", user: "buat soal" }

export interface SentRequest {
  url: string
  raw: string
  body: Record<string, any>
  headers: Headers
  signal: AbortSignal | null | undefined
}

type Reply = Response | Error | "hang" | ((request: SentRequest) => Response)

const asText = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value)

/** A completed OpenAI Responses reply. */
export const ok = (value: unknown, extra: Record<string, unknown> = {}) =>
  Response.json({
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: asText(value) }] }],
    ...extra
  })

/** An Anthropic-compatible messages reply. */
export const anthropicOk = (value: unknown, stop_reason = "end_turn") =>
  Response.json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "m",
    content: [{ type: "text", text: asText(value) }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 3, output_tokens: 2 }
  })

export const fail = (status: number, message = "nope") =>
  Response.json({ type: "error", error: { type: "invalid_request_error", message } }, { status })

export const sseEvent = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`
export const delta = (text: string) => sseEvent({ type: "response.output_text.delta", delta: text })
export const completed = (response: unknown = { status: "completed" }) =>
  sseEvent({ type: "response.completed", response })
export const sse = (...events: Array<string>) =>
  new Response(events.join(""), { headers: { "content-type": "text/event-stream" } })

/** Answers fetch with the given replies in order; a trailing function keeps answering. */
export function serve(...replies: Array<Reply>): Array<SentRequest> {
  const sent: Array<SentRequest> = []
  vi.stubGlobal("fetch", async (target: RequestInfo | URL, init: RequestInit = {}) => {
    const raw = await new Response(init.body ?? null).text()
    const request = {
      url: String(target),
      raw,
      body: raw ? JSON.parse(raw) : {},
      headers: new Headers(init.headers),
      signal: init.signal
    }
    sent.push(request)
    const reply = (typeof replies[0] === "function" ? replies[0] : replies.shift()) ?? fail(418)
    if (reply instanceof Error) throw reply
    if (reply === "hang") {
      return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
    }
    return typeof reply === "function" ? reply(request) : reply
  })
  return sent
}

export function stubEnv(env: Record<string, string>) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
}

export const openAiLayers = (env: Record<string, string> = {}) =>
  createModelLayersFromResolved(resolveOpenAiLayerConfig({ OPENAI_API_KEY: "sk-test", OPENAI_BASE_URL: PROXY, ...env }))

/** AiService on the real OpenAI adapter with near-instant retries. */
export const openAiService = (env: Record<string, string> = {}) =>
  createAiService({
    layers: openAiLayers(env),
    provider: "openai",
    baseURL: PROXY,
    model: "gpt-6-luna",
    retryBaseMs: 1
  })

export const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
export const failure = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))
export const collect = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.map(Stream.runCollect(stream), (chunks) => Array.from(chunks))

/** Captures `[ai]` log lines. */
export function captureLogs(level: "info" | "warn") {
  const spy = vi.spyOn(console, level).mockImplementation(() => undefined)
  const lines = () => spy.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("[ai] "))
  return { lines, events: () => lines().map((line) => JSON.parse(line.slice(5)) as Record<string, any>) }
}

export function resetFakesAfterEach() {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })
}
