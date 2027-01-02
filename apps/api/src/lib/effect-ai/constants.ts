export const DEFAULT_MAX_TOKENS = 32000
export const DEFAULT_DISCUSSION_MAX_TOKENS = 16000
export const DEFAULT_VALIDATION_MAX_TOKENS = 8000
export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"

/** Environment keys and fallback models of each AI provider. */
export const AI_PROVIDER_DEFAULTS = {
  anthropic: {
    keyEnv: "ANTHROPIC_API_KEY",
    model: "claude-opus-4-5",
    discussionModel: "claude-haiku-4-5"
  },
  minimax: {
    keyEnv: "MINIMAX_API_KEY",
    urlEnv: "MINIMAX_ANTHROPIC_BASE_URL",
    url: "https://api.minimax.io/anthropic",
    model: "MiniMax-M2.7",
    discussionModel: "MiniMax-M2.7-highspeed"
  },
  openai: {
    keyEnv: "OPENAI_API_KEY",
    urlEnv: "OPENAI_BASE_URL",
    url: DEFAULT_OPENAI_BASE_URL,
    model: "gpt-6-luna",
    discussionModel: "gpt-6-luna"
  }
} as const
