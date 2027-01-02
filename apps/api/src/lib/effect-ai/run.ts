import type * as AiError from "@effect/ai/AiError"
import * as LanguageModel from "@effect/ai/LanguageModel"
import type * as Prompt from "@effect/ai/Prompt"
import * as Response from "@effect/ai/Response"
import { Duration, Effect, Option, Stream } from "effect"
import type { Layer, Schema } from "effect"
import { withAiSpan } from "../../api/telemetry"
import { AiGenerationError } from "../../errors"
import { traceModelCall, traceModelStream } from "../ai-tracing"
import { aiTimeoutError, mapAiError, type ProviderErrorContext } from "./errors"
import { logGenerateTextFailure, logGenerateTextSuccess } from "./logging"
import { AI_TIMEOUT_DEFAULTS_MS } from "./settings"

function withDeadline(timeoutMs: number) {
  return <A>(effect: Effect.Effect<A, AiGenerationError>) =>
    effect.pipe(Effect.timeoutFail({ duration: Duration.millis(timeoutMs), onTimeout: () => aiTimeoutError() }))
}

function isAiGenerationError(error: unknown): error is AiGenerationError {
  return (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    (error as { _tag: string })._tag === "AiGenerationError"
  )
}

export function isSuccessfulFinishReason(
  finishReason: Response.FinishReason,
  hasText: boolean
): boolean {
  if (finishReason === "stop") {
    return true
  }
  if (finishReason === "unknown" && hasText) {
    return true
  }
  return false
}

export interface RunGenerateTextInput {
  modelLayer: Layer.Layer<LanguageModel.LanguageModel>
  prompt: Prompt.Prompt
  model: string
  logEvent: string
  errorContext: ProviderErrorContext
  timeoutMs?: number
}

export function runGenerateText(input: RunGenerateTextInput): Effect.Effect<string, AiGenerationError> {
  return traceModelCall("generateText", input, () => generateText(input))
}

function generateText(
  input: RunGenerateTextInput
): Effect.Effect<string, AiGenerationError> {
  return withAiSpan(
    input.logEvent,
    Effect.gen(function*() {
      const t0 = Date.now()
      const response = yield* LanguageModel.generateText({
        prompt: input.prompt
      }).pipe(
        Effect.mapError((error) => mapAiError(error, input.errorContext)),
        Effect.provide(input.modelLayer),
        withDeadline(input.timeoutMs ?? AI_TIMEOUT_DEFAULTS_MS.generate)
      )

      const durationMs = Date.now() - t0
      const assistantText = response.text
      const hasAssistantText = assistantText.length > 0
      const finishReason = response.finishReason

      if (!isSuccessfulFinishReason(finishReason, hasAssistantText)) {
        const message = `AI returned incomplete output (finish_reason: ${finishReason})`
        logGenerateTextFailure({
          model: input.model,
          event: input.logEvent,
          durationMs,
          finishReason,
          message
        })
        return yield* Effect.fail(new AiGenerationError({ cause: message }))
      }

      if (!hasAssistantText) {
        logGenerateTextFailure({
          model: input.model,
          event: input.logEvent,
          durationMs,
          finishReason,
          message: "no assistant text block"
        })
        return yield* Effect.fail(new AiGenerationError({ cause: "AI returned no text block" }))
      }

      logGenerateTextSuccess({
        model: input.model,
        event: input.logEvent,
        durationMs,
        finishReason,
        usage: response.usage
      })

      return assistantText
    })
  )
}

export function runStreamText(input: RunGenerateTextInput): Stream.Stream<string, AiGenerationError> {
  return traceModelStream(input, streamText(input))
}

function streamText(
  input: RunGenerateTextInput
): Stream.Stream<string, AiGenerationError> {
  const expired = Effect.sleep(Duration.millis(input.timeoutMs ?? AI_TIMEOUT_DEFAULTS_MS.discussion)).pipe(
    Effect.andThen(() => Effect.fail(aiTimeoutError()))
  )
  return LanguageModel.streamText({
    prompt: input.prompt
  }).pipe(
    Stream.mapError((error) => mapAiError(error, input.errorContext)),
    Stream.filterMap((part) => part.type === "text-delta" ? Option.some(part.delta) : Option.none()),
    Stream.provideLayer(input.modelLayer),
    Stream.interruptWhen(expired)
  )
}

export interface RunGenerateObjectInput<A, I extends Record<string, unknown>> {
  modelLayer: Layer.Layer<LanguageModel.LanguageModel>
  prompt: Prompt.Prompt
  model: string
  logEvent: string
  errorContext: ProviderErrorContext
  schema: Schema.Schema<A, I, never>
  objectName: string
  timeoutMs?: number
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
      const response = yield* LanguageModel.generateObject({
        prompt: input.prompt,
        schema: input.schema,
        objectName: input.objectName
      }).pipe(
        Effect.mapError((error) => {
          if (isAiGenerationError(error)) {
            return error
          }
          return mapAiError(error as AiError.AiError, input.errorContext)
        }),
        Effect.provide(input.modelLayer),
        withDeadline(input.timeoutMs ?? AI_TIMEOUT_DEFAULTS_MS.generate),
        Effect.tapError((error) =>
          Effect.sync(() =>
            logGenerateTextFailure({
              model: input.model,
              event: input.logEvent,
              durationMs: Date.now() - t0,
              message: error.kind === "decode_failed" ? "decode_failed" : String(error.cause)
            })
          )
        )
      )

      const durationMs = Date.now() - t0
      logGenerateTextSuccess({
        model: input.model,
        event: input.logEvent,
        durationMs,
        finishReason: response.finishReason,
        usage: response.usage
      })

      return response.value
    })
  ).pipe(
    Effect.mapError((error) => {
      if (isAiGenerationError(error)) {
        return error
      }
      return new AiGenerationError({ cause: String(error) })
    })
  )
}

export function buildGenerateObjectResponse<A>(
  value: A
): LanguageModel.GenerateObjectResponse<Record<string, never>, A> {
  return new LanguageModel.GenerateObjectResponse(value, [
    Response.makePart("text", { text: JSON.stringify(value) }),
    Response.makePart("finish", {
      reason: "stop",
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        totalTokens: 2,
        reasoningTokens: undefined,
        cachedInputTokens: undefined
      }
    })
  ])
}
