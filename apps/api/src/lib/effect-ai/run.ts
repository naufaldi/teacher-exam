import type * as AiError from "@effect/ai/AiError"
import * as LanguageModel from "@effect/ai/LanguageModel"
import type * as Prompt from "@effect/ai/Prompt"
import { Duration, Effect, Option, Stream } from "effect"
import type { Layer, Schema } from "effect"
import { withAiSpan } from "../../api/telemetry"
import { AiGenerationError } from "../../errors"
import { traceModelCall, traceModelStream } from "../ai-tracing"
import { aiTimeoutError, mapAiError, type ProviderErrorContext } from "./errors"
import { logGenerateTextFailure, logGenerateTextSuccess } from "./logging"
import { AI_TIMEOUT_DEFAULTS_MS } from "./settings"

interface RunGenerateTextInput {
  modelLayer: Layer.Layer<LanguageModel.LanguageModel>
  prompt: Prompt.Prompt
  model: string
  logEvent: string
  errorContext: ProviderErrorContext
  timeoutMs?: number
}

interface RunGenerateObjectInput<A, I extends Record<string, unknown>> extends RunGenerateTextInput {
  schema: Schema.Schema<A, I, never>
  objectName: string
}

function callModel<A, E>(
  input: RunGenerateTextInput,
  call: Effect.Effect<A, E, LanguageModel.LanguageModel>
): Effect.Effect<A, AiGenerationError> {
  return call.pipe(
    Effect.mapError((error) =>
      error instanceof AiGenerationError ? error : mapAiError(error as AiError.AiError, input.errorContext)
    ),
    Effect.provide(input.modelLayer),
    Effect.timeoutFail({
      duration: Duration.millis(input.timeoutMs ?? AI_TIMEOUT_DEFAULTS_MS.generate),
      onTimeout: () => aiTimeoutError()
    })
  )
}

export function runGenerateText(input: RunGenerateTextInput): Effect.Effect<string, AiGenerationError> {
  return traceModelCall("generateText", input, () => generateText(input))
}

function generateText(input: RunGenerateTextInput): Effect.Effect<string, AiGenerationError> {
  return withAiSpan(
    input.logEvent,
    Effect.gen(function*() {
      const t0 = Date.now()
      const response = yield* callModel(input, LanguageModel.generateText({ prompt: input.prompt }))
      const { finishReason, text } = response
      const meta = { model: input.model, event: input.logEvent, durationMs: Date.now() - t0, finishReason }

      if (finishReason !== "stop" && !(finishReason === "unknown" && text.length > 0)) {
        const message = `AI returned incomplete output (finish_reason: ${finishReason})`
        logGenerateTextFailure({ ...meta, message })
        return yield* Effect.fail(new AiGenerationError({ cause: message }))
      }
      if (text.length === 0) {
        logGenerateTextFailure({ ...meta, message: "no assistant text block" })
        return yield* Effect.fail(new AiGenerationError({ cause: "AI returned no text block" }))
      }

      logGenerateTextSuccess({ ...meta, usage: response.usage })
      return text
    })
  )
}

export function runStreamText(input: RunGenerateTextInput): Stream.Stream<string, AiGenerationError> {
  return traceModelStream(input, streamText(input))
}

function streamText(input: RunGenerateTextInput): Stream.Stream<string, AiGenerationError> {
  const expired = Effect.sleep(Duration.millis(input.timeoutMs ?? AI_TIMEOUT_DEFAULTS_MS.discussion)).pipe(
    Effect.andThen(() => Effect.fail(aiTimeoutError()))
  )
  return LanguageModel.streamText({ prompt: input.prompt }).pipe(
    Stream.mapError((error) => mapAiError(error, input.errorContext)),
    Stream.filterMap((part) => part.type === "text-delta" ? Option.some(part.delta) : Option.none()),
    Stream.provideLayer(input.modelLayer),
    Stream.interruptWhen(expired)
  )
}

export function runGenerateObject<A, I extends Record<string, unknown>>(
  input: RunGenerateObjectInput<A, I>
): Effect.Effect<A, AiGenerationError> {
  return traceModelCall("generateObject", input, () => generateObject(input))
}

function generateObject<A, I extends Record<string, unknown>>(
  input: RunGenerateObjectInput<A, I>
): Effect.Effect<A, AiGenerationError> {
  return withAiSpan(
    "ai.languageModel.generateObject",
    Effect.gen(function*() {
      const t0 = Date.now()
      const meta = () => ({ model: input.model, event: input.logEvent, durationMs: Date.now() - t0 })
      const response = yield* callModel(
        input,
        LanguageModel.generateObject({ prompt: input.prompt, schema: input.schema, objectName: input.objectName })
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            logGenerateTextFailure({
              ...meta(),
              message: error.kind === "decode_failed" ? "decode_failed" : String(error.cause)
            })
          )
        )
      )

      logGenerateTextSuccess({ ...meta(), finishReason: response.finishReason, usage: response.usage })
      return response.value
    })
  )
}
