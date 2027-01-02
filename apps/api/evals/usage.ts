import { Effect, Schema } from "effect"
import { estimateCostUsd } from "../src/lib/ai-provenance"
import { type EvalError, evalError } from "./errors"

export interface Usage {
  readonly inputTokens: number
  readonly cachedInputTokens?: number
  readonly outputTokens: number
}

export type Prices = Readonly<Record<string, { readonly input: number; readonly output: number }>>
export type Pricing = (model: string, usage: Usage) => number | undefined

export const UsageSummarySchema = Schema.Struct({
  calls: Schema.Number,
  failedCalls: Schema.Number,
  inputTokens: Schema.Number,
  cachedInputTokens: Schema.Number,
  outputTokens: Schema.Number,
  costUsd: Schema.Number
})
export type UsageSummary = typeof UsageSummarySchema.Type

export const CallSchema = Schema.Struct({
  caseId: Schema.String,
  stage: Schema.String,
  model: Schema.String,
  status: Schema.Number,
  inputTokens: Schema.Number,
  cachedInputTokens: Schema.Number,
  outputTokens: Schema.Number,
  costUsd: Schema.Number
})
export type Call = typeof CallSchema.Type

const unpriced = (model: string) =>
  `No price for model "${model}". Pass --price ${model}=<inputUsd>,<outputUsd> (USD per million tokens).`

/** Parses `model=input,output` prices in USD per million tokens. */
export const parsePrices = (raw: ReadonlyArray<string>): Effect.Effect<Prices, EvalError> =>
  Effect.gen(function*() {
    const prices: Record<string, { input: number; output: number }> = {}
    for (const entry of raw) {
      const match = /^([^=]+)=(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(entry)
      if (match?.[1] === undefined) return yield* evalError(`Invalid --price "${entry}", expected model=input,output`)
      prices[match[1]] = { input: Number(match[2]), output: Number(match[3]) }
    }
    return prices
  })

/** Builds a cost function, refusing when any planned model has no price. */
export const makePricing = (models: ReadonlyArray<string>, prices: Prices): Effect.Effect<Pricing, EvalError> =>
  Effect.gen(function*() {
    const pricing: Pricing = (model, usage) => {
      const price = Object.hasOwn(prices, model) ? prices[model] : undefined
      return price === undefined
        ? estimateCostUsd(model, usage)
        : (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000
    }
    const missing = models.find((model) => pricing(model, { inputTokens: 0, outputTokens: 0 }) === undefined)
    if (missing !== undefined) return yield* evalError(unpriced(missing))
    return pricing
  })

type Json = Record<string, unknown>
const obj = (value: unknown): Json => typeof value === "object" && value !== null ? value as Json : {}
const num = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0

function parseJson(text: string): Json | undefined {
  try {
    return obj(JSON.parse(text))
  } catch {
    return undefined
  }
}

/** Extracts token usage from an OpenAI or Anthropic response body, JSON or event stream. */
export function readUsage(body: string): Required<Usage> | undefined {
  const whole = parseJson(body)
  const events = whole !== undefined
    ? [whole]
    : body.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => parseJson(line.slice(5)) ?? {})
  const usage: Json = {}
  for (const event of events) {
    const found = obj(event["usage"] ?? obj(event["response"])["usage"] ?? obj(event["message"])["usage"])
    for (const [key, value] of Object.entries(found)) if (value !== null) usage[key] = value
  }
  const input = usage["input_tokens"] ?? usage["prompt_tokens"]
  const output = usage["output_tokens"] ?? usage["completion_tokens"]
  if (typeof input !== "number" && typeof output !== "number") return undefined
  const anthropicRead = num(usage["cache_read_input_tokens"])
  const details = obj(usage["input_tokens_details"] ?? usage["prompt_tokens_details"])
  return {
    inputTokens: num(input) + anthropicRead + num(usage["cache_creation_input_tokens"]),
    cachedInputTokens: anthropicRead + num(details["cached_tokens"]),
    outputTokens: num(output)
  }
}

export function summarizeUsage(calls: ReadonlyArray<Call>): UsageSummary {
  const sum = (key: "inputTokens" | "cachedInputTokens" | "outputTokens" | "costUsd") =>
    calls.reduce((total, c) => total + c[key], 0)
  return {
    calls: calls.length,
    failedCalls: calls.filter((c) => c.status < 200 || c.status >= 300).length,
    inputTokens: sum("inputTokens"),
    cachedInputTokens: sum("cachedInputTokens"),
    outputTokens: sum("outputTokens"),
    costUsd: sum("costUsd")
  }
}

export interface Meter {
  readonly calls: ReadonlyArray<Call>
  readonly stage: (caseId: string | undefined, stage: string) => void
  readonly stop: (reason: string) => void
  readonly stopReason: () => string | null
  readonly wrap: (inner: typeof fetch) => typeof fetch
}

const MODEL_ENDPOINT = /\/(responses|messages|chat\/completions|embeddings)\/?$/

async function requestedModel(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<string | undefined> {
  const body = init?.body
  const text = typeof body === "string"
    ? body
    : body instanceof Uint8Array
    ? Buffer.from(body).toString("utf8")
    : input instanceof Request
    ? await input.clone().text()
    : ""
  const model = parseJson(text)?.["model"]
  return typeof model === "string" ? model : undefined
}

/** Meters every model HTTP call and blocks new calls once the budget is spent or usage cannot be priced. */
export function makeMeter(options: { pricing: Pricing; limitUsd: number; fallbackModel: string }): Meter {
  const calls: Array<Call> = []
  let current = { caseId: "", stage: "" }
  let spent = 0
  let reason: string | null = null
  const stop = (why: string) => {
    reason ??= why
  }
  const zero = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }

  const wrap = (inner: typeof fetch): typeof fetch => async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (!MODEL_ENDPOINT.test(url.pathname)) return inner(input, init)
    const model = (await requestedModel(input, init)) ?? options.fallbackModel
    if (options.pricing(model, zero) === undefined) stop(unpriced(model))
    if (reason !== null) throw new Error(`Eval run stopped: ${reason}`)
    const at = { ...current, model }
    let response: Response
    try {
      response = await inner(input, init)
    } catch (error) {
      calls.push({ ...at, ...zero, status: 0, costUsd: 0 })
      throw error
    }
    const usage = readUsage(await response.clone().text().catch(() => ""))
    if (usage === undefined && response.ok) stop(`Response from ${model} had no token usage`)
    const costUsd = options.pricing(model, usage ?? zero) ?? 0
    calls.push({ ...at, ...(usage ?? zero), status: response.status, costUsd })
    spent += costUsd
    if (spent >= options.limitUsd) stop(`Reached cost limit of $${options.limitUsd} (spent $${spent.toFixed(4)})`)
    return response
  }

  return {
    calls,
    stage: (caseId, stage) => {
      current = { caseId: caseId ?? current.caseId, stage }
    },
    stop,
    stopReason: () => reason,
    wrap
  }
}
