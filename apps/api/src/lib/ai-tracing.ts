import * as Telemetry from "@effect/ai/Telemetry"
import { Cause, Effect, Exit, Stream, Tracer } from "effect"
import { AsyncLocalStorage } from "node:async_hooks"
import type { AiService } from "../services/AiService"
import { estimateCostUsd, promptVersion } from "./ai-provenance"
import { aiTraceStorage } from "./ai-trace-context"
import type { TokenUsage } from "./effect-ai/logging"
import { AI_CREDIT_MESSAGE, AI_TIMEOUT_MESSAGE } from "./effect-ai/provider-http"
import { logWarn } from "./server-log"

export type TraceAttributes = Record<string, string | number | boolean | null | undefined>

type Operation = "exam.generate" | "question.regenerate" | "exam.validate" | "exam.discussion" | "question.image"
type ObservationType = "span" | "chain" | "generation" | "retriever" | "evaluator"
type ModelCallKind = "generateText" | "generateObject" | "streamText" | "generateImage"

interface ExporterConfig {
  readonly url: string
  readonly authorization: string
}

interface Span {
  readonly id: string
  readonly parentId: string | undefined
  readonly name: string
  readonly type: ObservationType
  readonly start: number
  end: number
  failed: boolean
  readonly attributes: TraceAttributes
  readonly metadata: TraceAttributes
}

interface CallScope {
  readonly attempt: number
  failure: string | undefined
}

interface Trace {
  readonly traceId: string
  readonly operation: Operation
  readonly config: ExporterConfig
  readonly root: Span
  readonly spans: Array<Span>
  readonly shared: TraceAttributes
  readonly done: Promise<void>
  readonly finish: (failed: boolean) => void
  attempts: number
  retrieval: Span | undefined
  cost: number
}

interface ActiveScope {
  readonly traceId: string
  readonly trace: Trace
  readonly call: CallScope
  readonly parentId: string
  readonly tags: TraceAttributes
  readonly deadline?: number
}

interface ScopedTracer extends Tracer.Tracer {
  readonly scope: ActiveScope
  readonly outer: Tracer.Tracer
}

const EXPORT_TIMEOUT_MS = 5000
const DEADLINE_SLACK_MS = 50
const pending = new Set<Promise<void>>()
const requestTraces = new AsyncLocalStorage<Array<Promise<void>>>()

function exporterConfig(): ExporterConfig | undefined {
  const publicKey = process.env["LANGFUSE_PUBLIC_KEY"]?.trim()
  const secretKey = process.env["LANGFUSE_SECRET_KEY"]?.trim()
  if (!publicKey || !secretKey) return undefined
  const base = (process.env["LANGFUSE_BASE_URL"]?.trim() || "https://cloud.langfuse.com").replace(/\/+$/, "")
  return {
    url: `${base}/api/public/otel/v1/traces`,
    authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`
  }
}

const hexId = (length: number) => crypto.randomUUID().replaceAll("-", "").slice(0, length)
const nanos = (ms: number) => `${Math.round(ms)}000000`

function otlpAttributes(attributes: TraceAttributes, prefix = "") {
  return Object.entries(attributes).flatMap<{ key: string; value: Record<string, string | number | boolean> }>(
    ([name, value]) => {
      if (value === undefined || value === null) return []
      const key = prefix + name
      if (typeof value === "boolean") return [{ key, value: { boolValue: value } }]
      if (typeof value === "number") {
        return [{ key, value: Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value } }]
      }
      return [{ key, value: { stringValue: value } }]
    }
  )
}

function otlpPayload(trace: Trace): string {
  const shared = [
    ...otlpAttributes({
      "langfuse.trace.name": trace.operation,
      "langfuse.version": promptVersion(),
      "langfuse.environment": process.env["NODE_ENV"]
    }),
    ...otlpAttributes(trace.shared, "langfuse.trace.metadata.")
  ]
  return JSON.stringify({
    resourceSpans: [{
      resource: { attributes: otlpAttributes({ "service.name": "teacher-exam-api" }) },
      scopeSpans: [{
        scope: { name: "teacher-exam-ai" },
        spans: trace.spans.map((span) => ({
          traceId: trace.traceId,
          spanId: span.id,
          parentSpanId: span.parentId,
          name: span.name,
          kind: span.type === "generation" ? 3 : 1,
          startTimeUnixNano: nanos(span.start),
          endTimeUnixNano: nanos(span.end),
          attributes: [
            ...shared,
            ...otlpAttributes({ "langfuse.observation.type": span.type, ...span.attributes }),
            ...otlpAttributes(span.metadata, "langfuse.observation.metadata.")
          ],
          status: { code: span.failed ? 2 : 1 }
        }))
      }]
    }]
  })
}

async function exportTrace(trace: Trace): Promise<void> {
  try {
    const response = await globalThis.fetch(trace.config.url, {
      method: "POST",
      headers: {
        "authorization": trace.config.authorization,
        "content-type": "application/json",
        "x-langfuse-ingestion-version": "4"
      },
      body: otlpPayload(trace),
      signal: AbortSignal.timeout(EXPORT_TIMEOUT_MS)
    })
    await response.body?.cancel()
    if (!response.ok) logWarn("ai_trace_export_failed", { status: response.status })
  } catch {
    logWarn("ai_trace_export_failed", { status: "unreachable" })
  }
}

function makeSpan(name: string, type: ObservationType, parentId?: string): Span {
  const start = Date.now()
  return { id: hexId(16), parentId, name, type, start, end: start, failed: false, attributes: {}, metadata: {} }
}

function childSpan(trace: Trace, name: string, type: ObservationType, parentId = trace.root.id): Span {
  const span = makeSpan(name, type, parentId)
  trace.spans.push(span)
  return span
}

function endSpan(span: Span, failed = false): void {
  span.end = Date.now()
  span.failed = failed
}

function endRetrieval(trace: Trace, failed = false): void {
  if (trace.retrieval === undefined) return
  endSpan(trace.retrieval, failed)
  trace.retrieval = undefined
}

function startTrace(config: ExporterConfig, operation: Operation, shared: TraceAttributes): Trace {
  const root = makeSpan(operation, operation === "exam.validate" ? "evaluator" : "chain")
  let resolve = () => {}
  const done = new Promise<void>((settle) => {
    resolve = settle
  })
  const trace: Trace = {
    traceId: hexId(32),
    operation,
    config,
    root,
    spans: [root],
    shared: { ...shared },
    done,
    attempts: 0,
    retrieval: undefined,
    cost: 0,
    finish: (failed) => {
      endRetrieval(trace, failed)
      endSpan(root, failed)
      if (trace.cost > 0) root.metadata["cost_usd"] = trace.cost
      const sent = exportTrace(trace).finally(() => {
        pending.delete(sent)
        resolve()
      })
      pending.add(sent)
    }
  }
  if (operation === "exam.generate") trace.retrieval = childSpan(trace, "retrieval", "retriever")
  requestTraces.getStore()?.push(done)
  return trace
}

function activeScope(): ActiveScope | undefined {
  return aiTraceStorage.getStore() as ActiveScope | undefined
}

const scopedTracer = (tracer: Tracer.Tracer) => "scope" in tracer ? tracer as ScopedTracer : undefined

function withScope<A, E, R>(
  use: (scope: ActiveScope | undefined) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
  return Effect.tracerWith((tracer) => use(scopedTracer(tracer)?.scope))
}

function contextTracer(current: Tracer.Tracer, scope: ActiveScope): ScopedTracer {
  const outer = scopedTracer(current)?.outer ?? current
  return {
    ...Tracer.make({
      span: (...args) => outer.span(...args),
      context: (run, fiber) => aiTraceStorage.run(scope, () => outer.context(run, fiber))
    }),
    scope,
    outer
  }
}

const newCall = (attempt: number): CallScope => ({ attempt, failure: undefined })

const rootScope = (trace: Trace): ActiveScope => ({
  traceId: trace.traceId,
  trace,
  call: newCall(1),
  parentId: trace.root.id,
  tags: {}
})

function inScope<A, E, R>(scope: ActiveScope, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
  return Effect.tracerWith((outer) => Effect.withTracer(effect, contextTracer(outer, scope)))
}

/** Runs an effect as one AI trace and exports it in the background. Joins the active trace when there is one. */
export function traceOperation<A, E, R>(
  operation: Operation,
  effect: Effect.Effect<A, E, R>,
  options: {
    readonly attributes?: () => TraceAttributes
    readonly retrieval?: boolean
    readonly summarize?: (exit: Exit.Exit<A, E>) => { failed: boolean; attributes: TraceAttributes }
  } = {}
): Effect.Effect<A, E, R> {
  return withScope((active) => {
    const config = exporterConfig()
    if (config === undefined || active !== undefined) return effect
    const trace = startTrace(config, operation, options.attributes?.() ?? {})
    if (options.retrieval === true) trace.retrieval ??= childSpan(trace, "retrieval", "retriever")
    return inScope(rootScope(trace), effect).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          const summary = options.summarize?.(exit)
          Object.assign(trace.shared, summary?.attributes)
          trace.finish(summary?.failed ?? Exit.isFailure(exit))
        })
      )
    )
  })
}

/** Opens a trace now for an effect that runs after the response starts, so `withTraceFlush` waits for it. */
export function openTrace(
  operation: Operation,
  attributes: TraceAttributes
): <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> {
  const config = exporterConfig()
  if (config === undefined) return (effect) => effect
  const trace = startTrace(config, operation, attributes)
  return (effect) =>
    inScope(rootScope(trace), effect).pipe(
      Effect.onExit((exit) => Effect.sync(() => trace.finish(Exit.isFailure(exit))))
    )
}

/** Records content-free retrieval metadata on the active trace and closes its retrieval span. */
export function annotateRetrieval(metadata: TraceAttributes): Effect.Effect<void> {
  return withScope((scope) =>
    Effect.sync(() => {
      const trace = scope?.trace
      if (trace?.retrieval === undefined) return
      Object.assign(trace.retrieval.metadata, metadata)
      endRetrieval(trace, metadata["status"] === "error")
    })
  )
}

/** Adds content-free attributes to every span of the active trace. */
export function annotateTrace(attributes: TraceAttributes): Effect.Effect<void> {
  return withScope((scope) => Effect.sync(() => Object.assign(scope?.trace.shared ?? {}, attributes)))
}

/** Labels the model calls made inside `effect`. */
export function withTraceTags<A, E, R>(
  tags: TraceAttributes,
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
  return withScope((scope) =>
    scope === undefined ? effect : inScope({ ...scope, tags: { ...scope.tags, ...tags } }, effect)
  )
}

/** Adds an evaluator span holding content-free scores to the active trace. */
export function traceScores(name: string, scores: TraceAttributes): Effect.Effect<void> {
  return withScope((scope) =>
    Effect.sync(() => {
      if (scope === undefined) return
      const span = childSpan(scope.trace, name, "evaluator", scope.parentId)
      Object.assign(span.metadata, scores)
      endSpan(span)
    })
  )
}

/** Groups the calls inside `effect` under an evaluator span; `effect` reports its scores through `annotate`. */
export function traceEvaluator<A, E, R>(
  name: string,
  metadata: TraceAttributes,
  effect: (annotate: (scores: TraceAttributes) => void) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
  return withScope((scope) => {
    if (scope === undefined) return effect(() => undefined)
    const span = childSpan(scope.trace, name, "evaluator", scope.parentId)
    Object.assign(span.metadata, metadata)
    const inner = effect((scores) => Object.assign(span.metadata, scores))
    return inScope({ ...scope, parentId: span.id, tags: { ...scope.tags, stage: name } }, inner).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isFailure(exit)) span.metadata["error_kind"] = errorKind(exit.cause, span)
          endSpan(span, Exit.isFailure(exit))
        })
      )
    )
  })
}

/** Records model calls interrupted after `deadline` (epoch ms) as timeouts. */
export function withTraceDeadline<A, E, R>(
  deadline: number,
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
  return withScope((scope) => scope === undefined ? effect : inScope({ ...scope, deadline }, effect))
}

/** Times a synchronous parse step as a child span of the active trace. */
export function traceParse<A>(parse: () => A, summarize: (result: A) => TraceAttributes | undefined): A {
  const trace = activeScope()?.trace
  if (trace === undefined) return parse()
  const span = childSpan(trace, "parse", "span")
  const result = parse()
  const metadata = summarize(result)
  Object.assign(span.metadata, metadata)
  endSpan(span, metadata === undefined)
  return result
}

function errorKind(cause: Cause.Cause<unknown>, span: Span): string {
  if (Cause.isInterruptedOnly(cause)) return "interrupted"
  if (span.attributes["gen_ai.response.finish_reasons"] === "length") return "truncated"
  const error = Cause.squash(cause) as { cause?: unknown; error?: unknown; kind?: unknown } | undefined
  const message = String(error?.cause ?? error?.error ?? "")
  const status = /(?:HTTP|returned) (\d{3})/.exec(message)?.[1]
  if (status !== undefined) return `http_${status}`
  if (error?.kind === "timeout" || message.includes(AI_TIMEOUT_MESSAGE) || /time(d)? ?out|abort/i.test(message)) {
    return "timeout"
  }
  if (message.includes(AI_CREDIT_MESSAGE)) return "credit"
  if (/fetch failed|connection|network/i.test(message)) return "network"
  if (error?.kind === "decode_failed" || span.type === "evaluator") return "invalid_output"
  return span.attributes["gen_ai.response.finish_reasons"] === undefined ? "provider_error" : "invalid_output"
}

/** Receives the outcome of one model call. */
export type RecordModelUsage = (finishReason: string, usage: TokenUsage) => void

function startModelCall(scope: ActiveScope, kind: ModelCallKind, model: string, provider: string | undefined) {
  const { call, trace } = scope
  endRetrieval(trace)
  const span = childSpan(trace, `model.${kind}`, "generation", scope.parentId)
  Object.assign(span.attributes, {
    "gen_ai.operation.name": kind === "generateImage" ? "generate_content" : "chat",
    "gen_ai.provider.name": provider,
    "gen_ai.request.model": model
  })
  Object.assign(span.metadata, {
    operation: trace.operation,
    ...scope.tags,
    attempt: call.attempt,
    fallback_reason: call.failure
  })
  call.failure = undefined

  const record: RecordModelUsage = (finishReason, usage) => {
    const input = usage.inputTokens ?? 0
    const output = usage.outputTokens ?? 0
    const cached = usage.cachedInputTokens ?? 0
    const reasoning = usage.reasoningTokens ?? 0
    const inclusiveInput = provider === "openai" || provider === undefined ? input : input + cached
    const total = inclusiveInput + output
    Object.assign(span.attributes, {
      "gen_ai.response.finish_reasons": finishReason,
      "gen_ai.usage.input_tokens": inclusiveInput,
      "gen_ai.usage.output_tokens": output,
      "gen_ai.usage.cache_read.input_tokens": usage.cachedInputTokens,
      "gen_ai.usage.reasoning.output_tokens": usage.reasoningTokens,
      "langfuse.observation.usage_details": JSON.stringify({
        input: Math.max(0, inclusiveInput - cached),
        ...(cached > 0 ? { input_cached_tokens: cached } : {}),
        output: Math.max(0, output - reasoning),
        ...(reasoning > 0 ? { output_reasoning_tokens: reasoning } : {}),
        total
      })
    })
    const cost = estimateCostUsd(model, usage)
    if (cost !== undefined) {
      trace.cost += cost
      span.attributes["langfuse.observation.cost_details"] = JSON.stringify({ total: cost })
    }
  }

  const capture: Telemetry.SpanTransformer = ({ response }) => {
    for (const part of response) {
      if (part.type === "finish") record(part.reason, part.usage)
    }
  }

  const end = (exit: Exit.Exit<unknown, unknown>) =>
    Effect.sync(() => {
      if (Exit.isFailure(exit)) {
        call.failure = scope.deadline !== undefined && Date.now() >= scope.deadline - DEADLINE_SLACK_MS &&
            Cause.isInterruptedOnly(exit.cause)
          ? "timeout"
          : errorKind(exit.cause, span)
        span.metadata["error_kind"] = call.failure
        span.attributes["gen_ai.response.finish_reasons"] ??= "error"
      }
      endSpan(span, Exit.isFailure(exit))
    })

  return { record, capture, end }
}

interface ModelCall {
  readonly model: string
  readonly errorContext: { readonly provider?: string }
}

/** Records one model call, with its token usage even when the output is unusable. */
export function traceModelCall<A, E, R>(
  kind: ModelCallKind,
  { errorContext, model }: ModelCall,
  call: (record: RecordModelUsage) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> {
  return withScope((scope) => {
    if (scope === undefined) return call(() => undefined)
    const { capture, end, record } = startModelCall(scope, kind, model, errorContext.provider)
    return call(record).pipe(
      Effect.provideService(Telemetry.CurrentSpanTransformer, capture),
      Effect.onExit((exit) => end(exit))
    )
  })
}

/** Records one streamed model call. */
export function traceModelStream<A, E, R>(
  { errorContext, model }: ModelCall,
  stream: Stream.Stream<A, E, R>
): Stream.Stream<A, E, R> {
  return Stream.unwrap(withScope((scope) =>
    Effect.sync(() => {
      if (scope === undefined) return stream
      const { capture, end } = startModelCall(scope, "streamText", model, errorContext.provider)
      return stream.pipe(
        Stream.provideService(Telemetry.CurrentSpanTransformer, capture),
        Stream.ensuringWith((exit) => end(exit))
      )
    })
  ))
}

function nextCall(scope: ActiveScope): ActiveScope {
  endRetrieval(scope.trace)
  scope.trace.attempts += 1
  return { ...scope, call: newCall(scope.trace.attempts) }
}

function traceCall<A, E>(operation: Operation, effect: Effect.Effect<A, E>): Effect.Effect<A, E> {
  return traceOperation(
    operation,
    withScope((scope) => scope === undefined ? effect : inScope(nextCall(scope), effect))
  )
}

function traceStream<A, E>(stream: Stream.Stream<A, E>): Stream.Stream<A, E> {
  return Stream.unwrapScoped(Effect.gen(function*() {
    const outer = yield* Effect.tracer
    const scope = scopedTracer(outer)?.scope
    if (scope !== undefined) yield* Effect.withTracerScoped(contextTracer(outer, nextCall(scope)))
    return stream
  }))
}

/** Gives each AI service call its own attempt inside the active trace, or a trace of its own. Streams need an open trace. */
export function traceAiService(service: AiService): AiService {
  if (exporterConfig() === undefined) return service
  const generatePlainText = service.generatePlainText?.bind(service)
  return {
    ...service,
    ...(generatePlainText === undefined
      ? {}
      : { generatePlainText: (input) => traceCall("question.image", generatePlainText(input)) }),
    generate: (input) => traceCall("question.regenerate", service.generate(input)),
    generateRaw: (input) => traceCall("question.image", service.generateRaw(input)),
    validateCurriculum: (input) => traceCall("exam.validate", service.validateCurriculum(input)),
    generateDiscussion: (input) => traceCall("exam.discussion", service.generateDiscussion(input)),
    streamDiscussion: (input) => traceStream(service.streamDiscussion(input))
  }
}

/** Waits for trace exports already started. */
export async function flushAiTraces(): Promise<void> {
  await Promise.all(pending)
}

/** Runs a request and hands the completion of the traces it started to `waitUntil`. */
export async function withTraceFlush<A>(
  handle: () => Promise<A>,
  waitUntil: ((promise: Promise<unknown>) => void) | undefined
): Promise<A> {
  if (waitUntil === undefined || exporterConfig() === undefined) return handle()
  const traces: Array<Promise<void>> = []
  try {
    return await requestTraces.run(traces, handle)
  } finally {
    if (traces.length > 0) waitUntil(Promise.all(traces))
  }
}
