import {
  type CurriculumValidationItem,
  CurriculumValidationItemSchema,
  type GeneratedQuestion,
  GeneratedQuestionSchema,
  ValidationStatusSchema
} from "@teacher-exam/shared"
import type { Stream } from "effect"
import { Duration, Effect, Either, Schedule, Schema } from "effect"
import { AiGenerationError } from "../errors"
import { logAiEvent } from "../lib/ai-log"
import { traceAiService } from "../lib/ai-tracing"
import { AI_PROVIDER_DEFAULTS } from "../lib/effect-ai/constants"
import {
  type AiProvider,
  createModelLayersFromResolved,
  type ModelLayers,
  resolveAnthropicLayerConfig,
  type ResolvedModelLayerConfig,
  resolveMinimaxLayerConfig,
  resolveOpenAiLayerConfig
} from "../lib/effect-ai/layers"
import { buildPrompt, type BuildPromptInput } from "../lib/effect-ai/prompt"
import { runGenerateObject, runGenerateText, runStreamText } from "../lib/effect-ai/run"
import {
  fromWireQuestions,
  WireQuestionsEnvelopeSchema,
  WireQuestionsNoFiguresEnvelopeSchema
} from "../lib/effect-ai/schemas/generated-questions-wire"
import { type AiOperation, aiTimeoutMs } from "../lib/effect-ai/settings"
import { stripCodeFence } from "../lib/normalize-ai-output"
import { parseGeneratedQuestionsStrict } from "../lib/parse-generated-questions"
import { assertAiProviderReady } from "../lib/production-ai-config"
import { parseAiJsonArray } from "../lib/repair-ai-json"

/** Extra attempts after a transient provider failure (429, 5xx, dropped connection). */
const AI_TRANSIENT_RETRIES = 2
const DEFAULT_RETRY_BASE_MS = 1000

const GeneratedQuestionsBatchSchema = Schema.Struct({ questions: Schema.Array(GeneratedQuestionSchema) })

const CurriculumValidationBatchSchema = Schema.Struct({
  items: Schema.Array(Schema.Struct({ number: Schema.Int, status: ValidationStatusSchema, reason: Schema.String }))
})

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
  streamDiscussion: (input: DiscussionInput) => Stream.Stream<string, AiGenerationError>
}

export interface AiServiceConfig {
  layers: ModelLayers
  provider?: AiProvider
  baseURL?: string
  model?: string
  pdfModel?: string
  discussionModel?: string
  retryBaseMs?: number
}

type AiEffect<A> = Effect.Effect<A, AiGenerationError>

interface StructuredCall<A, I extends Record<string, unknown>, B> {
  slot: keyof ModelLayers
  operation: AiOperation
  objectName: string
  schema: Schema.Schema<A, I, never>
  fromObject: (value: A) => AiEffect<B>
  fromText: (text: string) => AiEffect<B>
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

function expectCount<A>(
  items: AiEffect<ReadonlyArray<A>>,
  expected: number,
  noun: string
): AiEffect<ReadonlyArray<A>> {
  return items.pipe(Effect.filterOrFail(
    (list) => list.length === expected,
    (list) => new AiGenerationError({ cause: `Expected ${expected} ${noun}, got ${list.length}` })
  ))
}

export function createAiService(config: AiServiceConfig): AiService {
  const generateModel = config.model ?? AI_PROVIDER_DEFAULTS.anthropic.model
  const pdfModel = config.pdfModel ?? generateModel
  const discussionModel = config.discussionModel ?? AI_PROVIDER_DEFAULTS.anthropic.discussionModel
  const errorContext = {
    ...(config.provider !== undefined ? { provider: config.provider } : {}),
    ...(config.baseURL !== undefined ? { baseURL: config.baseURL } : {})
  }
  const schedule = Schedule.exponential(Duration.millis(config.retryBaseMs ?? DEFAULT_RETRY_BASE_MS)).pipe(
    Schedule.intersect(Schedule.recurs(AI_TRANSIENT_RETRIES))
  )

  const retry = <A>(effect: AiEffect<A>): AiEffect<A> =>
    effect.pipe(Effect.retry({ schedule, while: (error) => error.kind === "transient" }))

  const modelFor = (input: BuildPromptInput) => input.pdfBytes !== undefined ? pdfModel : generateModel
  const slotFor = (input: BuildPromptInput) => input.pdfBytes !== undefined ? "pdf" : "text"

  const call = (input: BuildPromptInput, slot: keyof ModelLayers, operation: AiOperation, method: string) => ({
    modelLayer: config.layers[slot],
    prompt: buildPrompt(input),
    model: slot === "discussion" || slot === "validation" ? discussionModel : modelFor(input),
    logEvent: `ai.languageModel.${method}`,
    errorContext,
    timeoutMs: aiTimeoutMs(operation)
  })

  const text = (input: BuildPromptInput, slot: keyof ModelLayers, operation: AiOperation) =>
    retry(runGenerateText(call(input, slot, operation, "generateText")))

  /** Asks for structured output and falls back to plain text when the schema is rejected or the output undecodable. */
  const structured = <A, I extends Record<string, unknown>, B>(
    input: BuildPromptInput,
    { fromObject, fromText, objectName, operation, schema, slot }: StructuredCall<A, I, B>
  ): AiEffect<B> =>
    retry(runGenerateObject({ ...call(input, slot, operation, "generateObject"), schema, objectName })).pipe(
      Effect.andThen((value) => fromObject(value)),
      Effect.catchIf(
        (error) => error.kind === "schema_rejected" || error.kind === "decode_failed",
        (error) =>
          Effect.gen(function*() {
            logAiEvent("ai.structured.fallback", "warn", { objectName, reason: error.kind })
            yield* Effect.annotateCurrentSpan("ai.fallback.reason", error.kind ?? "unknown")
            const raw = yield* text(input, slot, operation)
            return yield* fromText(raw)
          })
      )
    )

  const questions = <B>(
    input: GenerateRawInput,
    fromObject: (raw: ReadonlyArray<unknown>) => AiEffect<B>,
    fromText: (raw: string) => AiEffect<B>
  ): AiEffect<B> => {
    const ask = <A extends { readonly questions: ReadonlyArray<unknown> }, I extends Record<string, unknown>>(
      schema: Schema.Schema<A, I, never>
    ) =>
      structured(input, {
        slot: slotFor(input),
        operation: input.operation ?? "generate",
        objectName: "exam_questions",
        schema,
        fromObject: (batch) => fromObject(fromWireQuestions(batch.questions)),
        fromText
      })
    if (config.provider !== "openai") return ask(GeneratedQuestionsBatchSchema)
    return ask(input.figures === false ? WireQuestionsNoFiguresEnvelopeSchema : WireQuestionsEnvelopeSchema)
  }

  return {
    generateRaw(input) {
      if (input.plainText === true) {
        const operation = input.operation ?? "generate"
        return text(input, operation === "validation" ? "validation" : slotFor(input), operation)
      }
      return questions(input, (raw) => Effect.succeed(JSON.stringify(raw)), (raw) => Effect.succeed(raw))
    },

    generate(input) {
      const { expectedCount } = input
      const generated = questions<ReadonlyArray<GeneratedQuestion>>(
        input,
        (raw) =>
          Schema.decodeUnknown(Schema.Array(GeneratedQuestionSchema))(raw).pipe(
            Effect.mapError(() =>
              new AiGenerationError({ cause: "Structured output failed schema validation", kind: "decode_failed" })
            )
          ),
        (raw) =>
          parseGeneratedQuestionsStrict(raw, expectedCount).pipe(
            Effect.tapError((e) =>
              Effect.sync(() =>
                logAiEvent("ai.generate.parse", "warn", { model: modelFor(input), cause: String(e.cause) })
              )
            )
          )
      )
      return expectCount(generated, expectedCount, "questions")
    },

    validateCurriculum({ expectedCount, system, user }) {
      const validated = structured({ system, user }, {
        slot: "validation",
        operation: "validation",
        objectName: "curriculum_validation",
        schema: CurriculumValidationBatchSchema,
        fromObject: (batch): AiEffect<ReadonlyArray<CurriculumValidationItem>> => Effect.succeed(batch.items),
        fromText: (raw) => parseCurriculumValidation(raw)
      })
      return expectCount(validated, expectedCount, "validation items")
    },

    generatePlainText: (input) => text(input, "text", "image"),

    streamDiscussion: (input) => runStreamText(call(input, "discussion", "discussion", "streamText"))
  }
}

function createAiServiceFromResolved(config: ResolvedModelLayerConfig): AiService {
  return traceAiService(createAiService({
    layers: createModelLayersFromResolved(config),
    provider: config.provider,
    ...(config.apiUrl !== undefined ? { baseURL: config.apiUrl } : {}),
    model: config.model,
    pdfModel: config.pdfModel,
    discussionModel: config.discussionModel
  }))
}

export function createDefaultAiService(): AiService {
  const { provider } = assertAiProviderReady()

  if (provider === "openai") {
    return createAiServiceFromResolved(resolveOpenAiLayerConfig())
  }

  if (provider === "minimax") {
    const primary = createAiServiceFromResolved(resolveMinimaxLayerConfig())
    let anthropic: AiService | undefined
    const serviceFor = (input: BuildPromptInput): AiService =>
      input.pdfBytes === undefined
        ? primary
        : (anthropic ??= createAiServiceFromResolved(resolveAnthropicLayerConfig()))
    return {
      ...primary,
      generate: (input) => serviceFor(input).generate(input),
      generateRaw: (input) => serviceFor(input).generateRaw(input)
    }
  }

  return createAiServiceFromResolved(resolveAnthropicLayerConfig())
}
