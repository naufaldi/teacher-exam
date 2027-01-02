import { AI_PROVIDER_DEFAULTS } from "./effect-ai/constants"

export type ProductionAiProvider = "openai" | "anthropic" | "minimax"

interface ProductionAiSelection {
  readonly provider: ProductionAiProvider
  readonly model: string
  readonly discussionModel: string
  readonly baseUrl?: string
}

interface AiConfigPresence {
  readonly provider: ProductionAiProvider
  readonly model: string
  readonly keyConfigured: boolean
}

const MISSING_OPENAI_KEY = "OPENAI_API_KEY is required when AI_PROVIDER=openai. Refusing to fall back to Anthropic."

export function readAiProvider(env: NodeJS.ProcessEnv = process.env): ProductionAiProvider {
  const raw = (env["AI_PROVIDER"] ?? "").trim().toLowerCase()
  if (raw === "" || raw === "openai") return "openai"
  if (raw === "anthropic" || raw === "minimax") return raw
  throw new Error(`AI_PROVIDER must be "anthropic", "minimax", or "openai", got "${raw}"`)
}

/** Models and base URL of one provider, from the environment or its defaults. */
export function readProviderSettings(provider: ProductionAiProvider, env: NodeJS.ProcessEnv) {
  const defaults = AI_PROVIDER_DEFAULTS[provider]
  return {
    apiKey: env[defaults.keyEnv]?.trim(),
    baseUrl: "url" in defaults ? env[defaults.urlEnv]?.trim() || defaults.url : undefined,
    model: env["AI_MODEL"]?.trim() || defaults.model,
    discussionModel: env["AI_DISCUSSION_MODEL"]?.trim() || defaults.discussionModel
  }
}

export function describeAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfigPresence {
  const provider = readAiProvider(env)
  const { apiKey, model } = readProviderSettings(provider, env)
  return { provider, model, keyConfigured: Boolean(apiKey) }
}

export function assertAiProviderReady(env: NodeJS.ProcessEnv = process.env): ProductionAiSelection {
  const provider = readAiProvider(env)
  const { apiKey, baseUrl, discussionModel, model } = readProviderSettings(provider, env)
  if (!apiKey) {
    throw new Error(
      provider === "openai"
        ? MISSING_OPENAI_KEY
        : `${AI_PROVIDER_DEFAULTS[provider].keyEnv} is required when AI_PROVIDER=${provider}.`
    )
  }
  return { provider, model, discussionModel, ...(baseUrl !== undefined ? { baseUrl } : {}) }
}
