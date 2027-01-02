import {
  type CurriculumValidationItem,
  CurriculumValidationItemSchema,
  type GeneratedQuestion,
  GeneratedQuestionSchema
} from "@teacher-exam/shared"
import type { Stream } from "effect"
import { Duration, Effect, Either, Schedule, Schema } from "effect"
import { AiGenerationError } from "../errors"
import { logAiEvent } from "../lib/ai-log"
import { traceAiService } from "../lib/ai-tracing"
import { DEFAULT_DISCUSSION_MODEL, DEFAULT_MODEL } from "../lib/effect-ai/constants"
import {
  createModelLayersFromResolved,
  type ModelLayers,
  resolveAnthropicLayerConfig,
  type ResolvedModelLayerConfig,
  resolveMinimaxLayerConfig,
  resolveOpenAiLayerConfig
} from "../lib/effect-ai/layers"
import { buildPrompt } from "../lib/effect-ai/prompt"
import { runGenerateObject, runGenerateText, runStreamText } from "../lib/effect-ai/run"
import { CURRICULUM_VALIDATION_OBJECT_NAME, GENERATED_QUESTIONS_OBJECT_NAME } from "../lib/effect-ai/schema-bridge"
import { CurriculumValidationBatchSchema } from "../lib/effect-ai/schemas/curriculum-validation"
import { GeneratedQuestionsBatchSchema } from "../lib/effect-ai/schemas/generated-questions"
import {
  fromWireQuestions,
  WireQuestionsEnvelopeSchema,
  WireQuestionsNoFiguresEnvelopeSchema
} from "../lib/effect-ai/schemas/generated-questions-wire"
import { type AiOperation, aiTimeoutMs } from "../lib/effect-ai/settings"
import { stripCodeFence } from "../lib/normalize-ai-output"
import { parseGeneratedQuestionsStrict } from "../lib/parse-generated-questions"
import { assertAiProviderReady, readAiProvider } from "../lib/production-ai-config"
import { parseAiJsonArray } from "../lib/repair-ai-json"

/** Extra attempts after a transient provider failure (429, 5xx, dropped connection). */
export const AI_TRANSIENT_RETRIES = 2
/** Upper bound of provider requests behind one structured AiService call. */
export const MAX_REQUESTS_PER_STRUCTURED_CALL = 2 * (AI_TRANSIENT_RETRIES + 1)
const DEFAULT_RETRY_BASE_MS = 1000

export interface GenerateInput {
  system: string
  user: string
  pdfBytes?: Buffer
  expectedCount: number
  figures?: boolean
  operation?: AiOperation
}

export interface DiscussionInput {
  system: string
  user: string
}

export interface ValidateCurriculumInput {
  system: string
  user: string
  expectedCount: number
}

export interface GenerateRawInput {
  system: string
  user: string
  pdfBytes?: Buffer
  figures?: boolean
  /** Skips the structured question schema for free-form output such as SVG. */
  plainText?: boolean
  operation?: AiOperation
}

export interface AiService {
  generate: (input: GenerateInput) => Effect.Effect<ReadonlyArray<GeneratedQuestion>, AiGenerationError>
  generateRaw: (input: GenerateRawInput) => Effect.Effect<string, AiGenerationError>
  validateCurriculum: (
    input: ValidateCurriculumInput
  ) => Effect.Effect<ReadonlyArray<CurriculumValidationItem>, AiGenerationError>
  generatePlainText?: (input: DiscussionInput) => Effect.Effect<string, AiGenerationError>
  generateDiscussion: (input: DiscussionInput) => Effect.Effect<string, AiGenerationError>
  streamDiscussion: (input: DiscussionInput) => Stream.Stream<string, AiGenerationError>
}

export interface AiServiceConfig {
  layers: ModelLayers
  provider?: "anthropic" | "minimax" | "openai"
  baseURL?: string
  model?: string
  pdfModel?: string
  discussionModel?: string
  retryBaseMs?: number
}

interface ResolvedAiModels {
  generateModel: string
  pdfModel: string
  discussionModel: string
  validationModel: string
}

function resolveModels(config: AiServiceConfig): ResolvedAiModels {
  const generateModel = config.model ?? DEFAULT_MODEL
  return {
    generateModel,
    pdfModel: config.pdfModel ?? generateModel,
    discussionModel: config.discussionModel ?? DEFAULT_DISCUSSION_MODEL,
    validationModel: config.discussionModel ?? DEFAULT_DISCUSSION_MODEL
  }
}

function errorContext(config: AiServiceConfig): {
  provider?: "anthropic" | "minimax" | "openai"
  baseURL?: string
} {
  return {
    ...(config.provider !== undefined ? { provider: config.provider } : {}),
    ...(config.baseURL !== undefined ? { baseURL: config.baseURL } : {})
  }
}

function parseCurriculumValidation(
  raw: string
): Effect.Effect<Array<CurriculumValidationItem>, AiGenerationError> {
  return Effect.gen(function*() {
    const parsed = yield* Effect.try({
      try: () => parseAiJsonArray(stripCodeFence(raw), "items"),
      catch: (cause) =>
        new AiGenerationError({
          cause: `AI returned non-JSON output: ${(cause as Error).message}`
        })
    })

    const decoded = Schema.decodeUnknownEither(Schema.Array(CurriculumValidationItemSchema))(parsed)
    if (Either.isLeft(decoded)) {
      return yield* Effect.fail(
        new AiGenerationError({
          cause: `AI validation output failed schema validation: ${String(decoded.left)}`
        })
      )
    }
    return Array.from(decoded.right)
  })
}

function withTransientRetry<A>(
  config: AiServiceConfig,
  effect: Effect.Effect<A, AiGenerationError>
): Effect.Effect<A, AiGenerationError> {
  const schedule = Schedule.exponential(Duration.millis(config.retryBaseMs ?? DEFAULT_RETRY_BASE_MS)).pipe(
    Schedule.intersect(Schedule.recurs(AI_TRANSIENT_RETRIES))
  )
  return effect.pipe(Effect.retry({ schedule, while: (error) => error.kind === "transient" }))
}

function withSchemaFallback<A>(
  objectName: string,
  structured: Effect.Effect<A, AiGenerationError>,
  fallback: () => Effect.Effect<A, AiGenerationError>
): Effect.Effect<A, AiGenerationError> {
  return structured.pipe(
    Effect.catchIf(
      (error) => error.kind === "schema_rejected" || error.kind === "decode_failed",
      (error) =>
        Effect.gen(function*() {
          logAiEvent("ai.structured.fallback", "warn", { objectName, reason: error.kind })
          yield* Effect.annotateCurrentSpan("ai.fallback.reason", error.kind ?? "unknown")
          return yield* fallback()
        })
    )
  )
}

function callGenerateText(
  config: AiServiceConfig,
  models: ResolvedAiModels,
  input: { system: string; user: string; pdfBytes?: Buffer },
  slot: "text" | "pdf" | "discussion" | "validation",
  operation: AiOperation
): Effect.Effect<string, AiGenerationError> {
  const modelLayer = config.layers[slot]
  const model = slot === "discussion" || slot === "validation"
    ? models.discussionModel
    : input.pdfBytes !== undefined
    ? models.pdfModel
    : models.generateModel

  return withTransientRetry(
    config,
    runGenerateText({
      modelLayer,
      prompt: buildPrompt(input),
      model,
      logEvent: "ai.languageModel.generateText",
      errorContext: errorContext(config),
      timeoutMs: aiTimeoutMs(operation)
    })
  )
}

function callGenerateObject<A, I extends Record<string, unknown>>(
  config: AiServiceConfig,
  models: ResolvedAiModels,
  input: { system: string; user: string; pdfBytes?: Buffer },
  slot: "text" | "pdf" | "discussion" | "validation",
  schema: Schema.Schema<A, I, never>,
  objectName: string,
  operation: AiOperation
): Effect.Effect<A, AiGenerationError> {
  const modelLayer = config.layers[slot]
  const model = slot === "discussion" || slot === "validation"
    ? models.discussionModel
    : input.pdfBytes !== undefined
    ? models.pdfModel
    : models.generateModel

  return withTransientRetry(
    config,
    runGenerateObject({
      modelLayer,
      prompt: buildPrompt(input),
      model,
      logEvent: "ai.languageModel.generateObject",
      errorContext: errorContext(config),
      schema,
      objectName,
      timeoutMs: aiTimeoutMs(operation)
    })
  )
}

function callGenerateQuestions(
  config: AiServiceConfig,
  models: ResolvedAiModels,
  input: GenerateRawInput,
  operation: AiOperation
): Effect.Effect<ReadonlyArray<unknown>, AiGenerationError> {
  const slot = input.pdfBytes !== undefined ? "pdf" : "text"
  const batch: Effect.Effect<{ readonly questions: ReadonlyArray<unknown> }, AiGenerationError> =
    config.provider !== "openai"
      ? callGenerateObject(
        config,
        models,
        input,
        slot,
        GeneratedQuestionsBatchSchema,
        GENERATED_QUESTIONS_OBJECT_NAME,
        operation
      )
      : callGenerateObject(
        config,
        models,
        input,
        slot,
        input.figures === false ? WireQuestionsNoFiguresEnvelopeSchema : WireQuestionsEnvelopeSchema,
        GENERATED_QUESTIONS_OBJECT_NAME,
        operation
      )
  return batch.pipe(Effect.map(({ questions }) => fromWireQuestions(questions)))
}

export function createAiService(config: AiServiceConfig): AiService {
  const models = resolveModels(config)

  const getDiscussionText = (input: DiscussionInput): Effect.Effect<string, AiGenerationError> =>
    callGenerateText(config, models, input, "discussion", "discussion").pipe(
      Effect.map((text) => stripCodeFence(text))
    )

  const streamDiscussionText = (input: DiscussionInput): Stream.Stream<string, AiGenerationError> =>
    runStreamText({
      modelLayer: config.layers.discussion,
      prompt: buildPrompt(input),
      model: models.discussionModel,
      logEvent: "ai.languageModel.streamText",
      errorContext: errorContext(config),
      timeoutMs: aiTimeoutMs("discussion")
    })

  return {
    generateRaw(input) {
      const operation = input.operation ?? "generate"
      if (input.plainText === true) {
        const textSlot = operation === "validation" ? "validation" : input.pdfBytes !== undefined ? "pdf" : "text"
        return callGenerateText(config, models, input, textSlot, operation)
      }
      const slot = input.pdfBytes !== undefined ? "pdf" : "text"
      return withSchemaFallback(
        GENERATED_QUESTIONS_OBJECT_NAME,
        callGenerateQuestions(config, models, input, operation).pipe(
          Effect.map((questions) => JSON.stringify(questions))
        ),
        () => callGenerateText(config, models, input, slot, operation)
      )
    },

    generate(input) {
      const { expectedCount } = input
      const slot = input.pdfBytes !== undefined ? "pdf" : "text"
      const generateModel = slot === "pdf" ? models.pdfModel : models.generateModel
      const operation = input.operation ?? "generate"

      return Effect.gen(function*() {
        const questions = yield* withSchemaFallback(
          GENERATED_QUESTIONS_OBJECT_NAME,
          callGenerateQuestions(config, models, input, operation).pipe(
            Effect.andThen((raw) =>
              Schema.decodeUnknown(Schema.Array(GeneratedQuestionSchema))(raw).pipe(
                Effect.mapError(() =>
                  new AiGenerationError({ cause: "Structured output failed schema validation", kind: "decode_failed" })
                )
              )
            )
          ),
          () =>
            Effect.gen(function*() {
              const text = yield* callGenerateText(config, models, input, slot, operation)
              return yield* parseGeneratedQuestionsStrict(text, expectedCount).pipe(
                Effect.tapError((e) =>
                  Effect.sync(() =>
                    logAiEvent("ai.generate.parse", "warn", {
                      model: generateModel,
                      cause: String(e.cause)
                    })
                  )
                )
              )
            })
        )

        if (questions.length !== expectedCount) {
          return yield* Effect.fail(
            new AiGenerationError({
              cause: `Expected ${expectedCount} questions, got ${questions.length}`
            })
          )
        }
        return questions
      })
    },

    validateCurriculum({ expectedCount, system, user }) {
      return Effect.gen(function*() {
        const batch = yield* withSchemaFallback(
          CURRICULUM_VALIDATION_OBJECT_NAME,
          callGenerateObject(
            config,
            models,
            { system, user },
            "validation",
            CurriculumValidationBatchSchema,
            CURRICULUM_VALIDATION_OBJECT_NAME,
            "validation"
          ),
          () =>
            Effect.gen(function*() {
              const text = yield* callGenerateText(
                config,
                models,
                { system, user },
                "validation",
                "validation"
              )
              const items = yield* parseCurriculumValidation(text)
              return { items: Array.from(items) }
            })
        )

        if (batch.items.length !== expectedCount) {
          return yield* Effect.fail(
            new AiGenerationError({
              cause: `Expected ${expectedCount} validation items, got ${batch.items.length}`
            })
          )
        }
        return batch.items
      })
    },

    generatePlainText(input) {
      return callGenerateText(config, models, input, "text", "image")
    },

    generateDiscussion(input) {
      return getDiscussionText(input)
    },

    streamDiscussion(input) {
      return streamDiscussionText(input)
    }
  }
}

function wrapPdfAnthropicProxy(primary: AiService, getAnthropicService: () => AiService): AiService {
  return {
    ...primary,
    generate(input) {
      if (input.pdfBytes !== undefined) {
        return getAnthropicService().generate(input)
      }
      return primary.generate(input)
    },
    generateRaw(input) {
      if (input.pdfBytes !== undefined) {
        return getAnthropicService().generateRaw(input)
      }
      return primary.generateRaw(input)
    },
    generateDiscussion(input) {
      return primary.generateDiscussion(input)
    },
    validateCurriculum(input) {
      return primary.validateCurriculum(input)
    },
    streamDiscussion(input) {
      return primary.streamDiscussion(input)
    }
  }
}

function createAiServiceFromResolved(config: ResolvedModelLayerConfig): AiService {
  const layers = createModelLayersFromResolved(config)
  return traceAiService(createAiService({
    layers,
    provider: config.provider,
    ...(config.apiUrl !== undefined ? { baseURL: config.apiUrl } : {}),
    model: config.model,
    pdfModel: config.pdfModel,
    discussionModel: config.discussionModel
  }))
}

export function createDefaultAiService(): AiService {
  const provider = readAiProvider()
  assertAiProviderReady()

  if (provider === "openai") {
    return createAiServiceFromResolved(resolveOpenAiLayerConfig())
  }

  if (provider === "minimax") {
    const minimaxConfig = resolveMinimaxLayerConfig()
    const minimaxService = createAiServiceFromResolved(minimaxConfig)
    let anthropicPdfService: AiService | undefined

    const getAnthropicPdfService = (): AiService => {
      if (anthropicPdfService !== undefined) {
        return anthropicPdfService
      }
      anthropicPdfService = createAiServiceFromResolved(resolveAnthropicLayerConfig())
      return anthropicPdfService
    }

    return wrapPdfAnthropicProxy(minimaxService, getAnthropicPdfService)
  }

  return createAiServiceFromResolved(resolveAnthropicLayerConfig())
}
