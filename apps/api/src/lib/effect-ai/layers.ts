import * as AnthropicClient from "@effect/ai-anthropic/AnthropicClient"
import * as AnthropicLanguageModel from "@effect/ai-anthropic/AnthropicLanguageModel"
import * as AiError from "@effect/ai/AiError"
import * as LanguageModel from "@effect/ai/LanguageModel"
import * as FetchHttpClient from "@effect/platform/FetchHttpClient"
import type { HttpClient } from "@effect/platform/HttpClient"
import { Effect, JSONSchema, Layer, Option, Redacted, type Schema, Stream } from "effect"
import { createMinimaxFetch, isMinimaxDnsFallbackEnabled } from "../minimax-fetch"
import { readProviderSettings } from "../production-ai-config"
import {
  AI_PROVIDER_DEFAULTS,
  DEFAULT_DISCUSSION_MAX_TOKENS,
  DEFAULT_MAX_TOKENS,
  DEFAULT_VALIDATION_MAX_TOKENS
} from "./constants"
import { completeOpenAiParts, isOpenAiPlatform, streamOpenAiParts } from "./openai-responses"
import type { OpenAiCompletionRequest, OpenAiJsonSchemaRequest } from "./openai-responses"
import { getPromptSystemContent, getPromptUserFileParts, getPromptUserText } from "./prompt"
import { wireSchemaFor } from "./schemas/generated-questions-wire"
import { readPositiveInt } from "./settings"

export type AiProvider = "anthropic" | "minimax" | "openai"

interface ReasoningEfforts {
  generate?: string
  discussion?: string
  validation?: string
}

export interface ResolvedModelLayerConfig {
  provider: AiProvider
  apiKey: string
  apiUrl?: string
  model: string
  pdfModel: string
  discussionModel: string
  maxTokens: number
  discussionMaxTokens: number
  validationMaxTokens: number
  reasoningEffort?: ReasoningEfforts
}

type ModelLayer = Layer.Layer<LanguageModel.LanguageModel>

export type ModelLayers = Record<"text" | "pdf" | "discussion" | "validation", ModelLayer>

function shouldUseMinimaxFetch(apiUrl: string | undefined): boolean {
  if (!isMinimaxDnsFallbackEnabled() || apiUrl === undefined) {
    return false
  }
  try {
    return new URL(apiUrl).hostname === "api.minimax.io"
  } catch {
    return false
  }
}

function buildFetchHttpLayer(apiUrl?: string): Layer.Layer<HttpClient> {
  if (shouldUseMinimaxFetch(apiUrl)) {
    return Layer.provide(
      FetchHttpClient.layer,
      Layer.succeed(FetchHttpClient.Fetch, createMinimaxFetch())
    )
  }
  return FetchHttpClient.layer
}

function unknownOpenAiError(method: string, cause: unknown): AiError.AiError {
  const description = cause instanceof Error ? cause.message : String(cause)
  return new AiError.UnknownError({
    module: "OpenAiLanguageModel",
    method,
    description,
    cause
  })
}

const openAiJsonSchemas = new WeakMap<object, Map<string, OpenAiJsonSchemaRequest>>()

function openAiJsonSchema(
  schema: Schema.Schema.Any,
  objectName: string
): OpenAiJsonSchemaRequest {
  const byName = openAiJsonSchemas.get(schema) ?? new Map<string, OpenAiJsonSchemaRequest>()
  openAiJsonSchemas.set(schema, byName)
  const cached = byName.get(objectName)
  if (cached !== undefined) {
    return cached
  }
  const built = buildOpenAiJsonSchema(schema, objectName)
  byName.set(objectName, built)
  return built
}

function buildOpenAiJsonSchema(
  schema: Schema.Schema.Any,
  objectName: string
): OpenAiJsonSchemaRequest {
  const wire = wireSchemaFor(schema)
  if (wire !== undefined) return { name: objectName, schema: wire }
  const document = JSONSchema.make(schema) as unknown as Record<string, unknown>
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(document)) {
    if (key !== "$schema") {
      rest[key] = value
    }
  }
  return { name: objectName, schema: rest }
}

function promptCacheKey(model: string, system: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < system.length; i++) {
    hash = Math.imul(hash ^ system.charCodeAt(i), 0x01000193)
  }
  return `teacher-exam:${model}:${(hash >>> 0).toString(16)}:${system.length}`
}

function buildOpenAiModelLayer(
  config: ResolvedModelLayerConfig,
  model: string,
  maxOutputTokens: number,
  reasoningEffort?: string
): ModelLayer {
  const request = (options: LanguageModel.ProviderOptions, signal: AbortSignal): OpenAiCompletionRequest => {
    const system = getPromptSystemContent(options.prompt) ?? ""
    const format = options.responseFormat
    return {
      apiKey: config.apiKey,
      ...(config.apiUrl !== undefined ? { apiUrl: config.apiUrl } : {}),
      ...(isOpenAiPlatform(config.apiUrl) ? { promptCacheKey: promptCacheKey(model, system) } : {}),
      model,
      maxOutputTokens,
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      signal,
      system,
      userText: getPromptUserText(options.prompt),
      files: getPromptUserFileParts(options.prompt),
      ...(format.type === "json" ? { jsonSchema: openAiJsonSchema(format.schema, format.objectName) } : {})
    }
  }
  return Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: (options) =>
        Effect.tryPromise({
          try: (signal) => completeOpenAiParts(request(options, signal)),
          catch: (cause) => unknownOpenAiError("generateText", cause)
        }),
      streamText: (options) =>
        Stream.suspend(() => {
          const controller = new AbortController()
          const parts = streamOpenAiParts(
            request(options, controller.signal)
          )
          const next = Effect.tryPromise({
            try: () => parts.next(),
            catch: (cause) => unknownOpenAiError("streamText", cause)
          })
          return Stream.unfoldEffect(
            undefined,
            () => Effect.map(next, (part) => part.done ? Option.none() : Option.some([part.value, undefined] as const))
          ).pipe(Stream.ensuring(Effect.sync(() => controller.abort())))
        })
    })
  )
}

export function createModelLayersFromResolved(config: ResolvedModelLayerConfig): ModelLayers {
  const { apiUrl, discussionModel, model, reasoningEffort } = config
  let build: (model: string, maxTokens: number, effort?: string) => ModelLayer
  if (config.provider === "openai") {
    build = (name, maxTokens, effort) => buildOpenAiModelLayer(config, name, maxTokens, effort)
  } else {
    const client = Layer.provide(
      AnthropicClient.layer({ apiKey: Redacted.make(config.apiKey), ...(apiUrl !== undefined ? { apiUrl } : {}) }),
      buildFetchHttpLayer(apiUrl)
    )
    build = (name, maxTokens) => Layer.provide(AnthropicLanguageModel.model(name, { max_tokens: maxTokens }), client)
  }
  return {
    text: build(model, config.maxTokens, reasoningEffort?.generate),
    pdf: build(config.provider === "openai" ? model : config.pdfModel, config.maxTokens, reasoningEffort?.generate),
    discussion: build(discussionModel, config.discussionMaxTokens, reasoningEffort?.discussion),
    validation: build(discussionModel, config.validationMaxTokens, reasoningEffort?.validation)
  }
}

function resolveReasoningEfforts(env: NodeJS.ProcessEnv): ReasoningEfforts {
  const efforts: ReasoningEfforts = {}
  for (const operation of ["generate", "discussion", "validation"] as const) {
    const effort = env[`AI_REASONING_EFFORT_${operation.toUpperCase()}`]?.trim()
    if (effort) efforts[operation] = effort
  }
  return efforts
}

function resolveLayerConfig(provider: AiProvider, env: NodeJS.ProcessEnv): ResolvedModelLayerConfig {
  const { apiKey, baseUrl, discussionModel, model } = readProviderSettings(provider, env)
  if (!apiKey) {
    throw new Error(`${AI_PROVIDER_DEFAULTS[provider].keyEnv} is required when AI_PROVIDER=${provider}`)
  }
  return {
    provider,
    apiKey,
    ...(baseUrl !== undefined ? { apiUrl: baseUrl } : {}),
    model,
    pdfModel: model,
    discussionModel,
    ...(provider === "openai" ? { reasoningEffort: resolveReasoningEfforts(env) } : {}),
    maxTokens: readPositiveInt(env, "AI_MAX_TOKENS_GENERATE") ?? DEFAULT_MAX_TOKENS,
    discussionMaxTokens: readPositiveInt(env, "AI_MAX_TOKENS_DISCUSSION") ?? DEFAULT_DISCUSSION_MAX_TOKENS,
    validationMaxTokens: readPositiveInt(env, "AI_MAX_TOKENS_VALIDATION") ?? DEFAULT_VALIDATION_MAX_TOKENS
  }
}

export function resolveAnthropicLayerConfig(env: NodeJS.ProcessEnv = process.env): ResolvedModelLayerConfig {
  return resolveLayerConfig("anthropic", env)
}

export function resolveMinimaxLayerConfig(env: NodeJS.ProcessEnv = process.env): ResolvedModelLayerConfig {
  return resolveLayerConfig("minimax", env)
}

export function resolveOpenAiLayerConfig(env: NodeJS.ProcessEnv = process.env): ResolvedModelLayerConfig {
  return resolveLayerConfig("openai", env)
}
