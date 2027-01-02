import { Effect, Either } from "effect"
import { describe, expect, it } from "vitest"
import { makeMeter, makePricing, parsePrices, readUsage, summarizeUsage } from "../usage"

const prices = (raw: Array<string>) => Effect.runSync(parsePrices(raw))
const pricing = (models: Array<string>, raw: Array<string> = []) => Effect.runSync(makePricing(models, prices(raw)))

const respond = (body: unknown, status = 200, type = "application/json"): typeof fetch =>
  (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": type }
    })) as typeof fetch

const call = (f: typeof fetch, model = "gpt-6-luna") =>
  f("https://api.openai.com/v1/responses", { method: "POST", body: JSON.stringify({ model }) })

const usage = (input: number, output: number) => ({ usage: { input_tokens: input, output_tokens: output } })

describe("pricing", () => {
  it("uses the built-in price for known models", () => {
    expect(pricing(["gpt-6-luna"])("gpt-6-luna", { inputTokens: 100_000, outputTokens: 1_000_000 }))
      .toBeCloseTo(0.51)
  })

  it("refuses a model without a price", () => {
    const result = Effect.runSync(Effect.either(makePricing(["mystery"], {})))
    expect(Either.isLeft(result) && result.left.message).toContain("--price mystery=")
  })

  it("accepts explicit prices per million tokens", () => {
    expect(pricing(["mystery"], ["mystery=2,10"])("mystery", { inputTokens: 500_000, outputTokens: 100_000 }))
      .toBeCloseTo(2)
  })

  it("rejects malformed prices", () => {
    expect(Either.isLeft(Effect.runSync(Effect.either(parsePrices(["mystery=abc"]))))).toBe(true)
  })
})

describe("readUsage", () => {
  it("reads OpenAI Responses usage", () => {
    const body = { usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } } }
    expect(readUsage(JSON.stringify(body))).toEqual({ inputTokens: 100, cachedInputTokens: 40, outputTokens: 20 })
  })

  it("counts Anthropic cache tokens as input", () => {
    const body = {
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 30, cache_creation_input_tokens: 7 }
    }
    expect(readUsage(JSON.stringify(body))).toEqual({ inputTokens: 47, cachedInputTokens: 30, outputTokens: 5 })
  })

  it("reads chat completions usage", () => {
    const body = { usage: { prompt_tokens: 8, completion_tokens: 2 } }
    expect(readUsage(JSON.stringify(body))).toEqual({ inputTokens: 8, cachedInputTokens: 0, outputTokens: 2 })
  })

  it("reads usage from event streams", () => {
    const openai = `event: response.completed\ndata: ${JSON.stringify({ response: usage(9, 3) })}\n\n`
    expect(readUsage(openai)).toEqual({ inputTokens: 9, cachedInputTokens: 0, outputTokens: 3 })
    const anthropic = `data: ${JSON.stringify({ message: usage(11, 1) })}\n\ndata: ${
      JSON.stringify({ usage: { output_tokens: 6 } })
    }\n\n`
    expect(readUsage(anthropic)).toEqual({ inputTokens: 11, cachedInputTokens: 0, outputTokens: 6 })
  })
})

describe("meter", () => {
  it("records every call and leaves the body readable", async () => {
    const meter = makeMeter({ pricing: pricing(["gpt-6-luna"]), limitUsd: 1, fallbackModel: "gpt-6-luna" })
    const f = meter.wrap(respond({ status: "incomplete", ...usage(100_000, 1_000_000) }))
    meter.stage("case-1", "generate")
    const res = await call(f)
    expect((await res.json()).status).toBe("incomplete")
    await call(f)
    expect(meter.calls).toHaveLength(2)
    expect(meter.calls[0]).toMatchObject({ caseId: "case-1", stage: "generate", model: "gpt-6-luna", status: 200 })
    expect(summarizeUsage(meter.calls)).toMatchObject({ calls: 2, inputTokens: 200_000, outputTokens: 2_000_000 })
  })

  it("records failed HTTP calls at zero cost", async () => {
    const meter = makeMeter({ pricing: pricing(["gpt-6-luna"]), limitUsd: 1, fallbackModel: "gpt-6-luna" })
    await call(meter.wrap(respond({ error: "nope" }, 429)))
    await expect(call(meter.wrap((async () => Promise.reject(new Error("down"))) as typeof fetch))).rejects.toThrow()
    expect(meter.calls.map((c) => [c.status, c.costUsd])).toEqual([[429, 0], [0, 0]])
    expect(summarizeUsage(meter.calls).failedCalls).toBe(2)
    expect(meter.stopReason()).toBeNull()
  })

  it("refuses further calls once the cost limit is reached", async () => {
    const meter = makeMeter({ pricing: pricing(["gpt-6-luna"]), limitUsd: 0.5, fallbackModel: "gpt-6-luna" })
    let sent = 0
    const inner = respond(usage(0, 1_000_000))
    const f = meter.wrap(((...args: Parameters<typeof fetch>) => (sent++, inner(...args))) as typeof fetch)
    await call(f)
    await expect(call(f)).rejects.toThrow(/cost limit/)
    expect(sent).toBe(1)
    expect(meter.stopReason()).toMatch(/cost limit/)
  })

  it("stops when a successful response reports no usage", async () => {
    const meter = makeMeter({ pricing: pricing(["gpt-6-luna"]), limitUsd: 1, fallbackModel: "gpt-6-luna" })
    await call(meter.wrap(respond({ output: [] })))
    expect(meter.stopReason()).toMatch(/no token usage/)
  })

  it("refuses to send a call for an unpriced model", async () => {
    const meter = makeMeter({ pricing: pricing(["gpt-6-luna"]), limitUsd: 1, fallbackModel: "gpt-6-luna" })
    await expect(call(meter.wrap(respond(usage(1, 1))), "other")).rejects.toThrow(/other/)
    expect(meter.stopReason()).toMatch(/other/)
  })

  it("ignores requests that are not model calls", async () => {
    const meter = makeMeter({ pricing: pricing(["gpt-6-luna"]), limitUsd: 1, fallbackModel: "gpt-6-luna" })
    await meter.wrap(respond({}))("https://dns.google/resolve?name=x")
    expect(meter.calls).toHaveLength(0)
  })
})
