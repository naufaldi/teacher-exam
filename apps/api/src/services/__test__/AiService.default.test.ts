import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  describeResolvedConfig,
  resolveAnthropicLayerConfig,
  resolveMinimaxLayerConfig,
  resolveOpenAiLayerConfig
} from "../../lib/effect-ai/layers"
import { createDefaultAiService } from "../AiService"

describe("createDefaultAiService", () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("requires ANTHROPIC_API_KEY when AI_PROVIDER=anthropic", () => {
    vi.stubEnv("AI_PROVIDER", "anthropic")
    vi.stubEnv("ANTHROPIC_API_KEY", "")

    expect(() => createDefaultAiService()).toThrow(/ANTHROPIC_API_KEY is required/)
  })

  it("builds anthropic service when AI_PROVIDER=anthropic", () => {
    vi.stubEnv("AI_PROVIDER", "anthropic")
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test")

    const ai = createDefaultAiService()
    expect(typeof ai.generate).toBe("function")
  })

  it("requires MINIMAX_API_KEY when AI_PROVIDER=minimax", () => {
    vi.stubEnv("AI_PROVIDER", "minimax")
    vi.stubEnv("MINIMAX_API_KEY", "")

    expect(() => createDefaultAiService()).toThrow(/MINIMAX_API_KEY is required/)
  })

  it("builds minimax service with DNS fallback config when AI_PROVIDER=minimax", () => {
    vi.stubEnv("AI_PROVIDER", "minimax")
    vi.stubEnv("MINIMAX_API_KEY", "minimax-test")
    vi.stubEnv("MINIMAX_ANTHROPIC_BASE_URL", "https://api.minimax.io/anthropic")

    const config = resolveMinimaxLayerConfig()
    const info = describeResolvedConfig(config)
    expect(info.provider).toBe("minimax")
    expect(info.apiUrl).toBe("https://api.minimax.io/anthropic")
    expect(info.usesMinimaxFetch).toBe(true)
  })

  it("requires OPENAI_API_KEY when AI_PROVIDER=openai", () => {
    vi.stubEnv("AI_PROVIDER", "openai")
    vi.stubEnv("OPENAI_API_KEY", "")

    expect(() => createDefaultAiService()).toThrow(/OPENAI_API_KEY is required/)
  })

  it("uses OPENAI_BASE_URL and model env overrides when AI_PROVIDER=openai", () => {
    vi.stubEnv("AI_PROVIDER", "openai")
    vi.stubEnv("OPENAI_API_KEY", "sk-openai-test")
    vi.stubEnv("OPENAI_BASE_URL", "https://proxy.example/v1")
    vi.stubEnv("AI_MODEL", "gpt-5.4-mini-custom")
    vi.stubEnv("AI_DISCUSSION_MODEL", "gpt-5.4-mini-fast")

    const config = resolveOpenAiLayerConfig()
    expect(config.apiUrl).toBe("https://proxy.example/v1")
    expect(config.model).toBe("gpt-5.4-mini-custom")
    expect(config.discussionModel).toBe("gpt-5.4-mini-fast")
  })

  it("rejects unknown AI_PROVIDER", () => {
    vi.stubEnv("AI_PROVIDER", "bogus")

    expect(() => createDefaultAiService()).toThrow(/must be "anthropic", "minimax", or "openai"/)
  })

  it("resolveAnthropicLayerConfig uses default models", () => {
    const config = resolveAnthropicLayerConfig({
      ANTHROPIC_API_KEY: "sk-ant-test"
    })
    expect(config.provider).toBe("anthropic")
    expect(config.model).toBe("claude-opus-4-5")
    expect(config.discussionModel).toBe("claude-haiku-4-5")
  })
})
