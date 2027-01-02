import { describe, expect, it } from "vitest"
import { configuredGenerationModel, estimateCostUsd, fingerprintPrompts, promptVersion } from "../ai-provenance"

describe("promptVersion", () => {
  it("is a stable short fingerprint", () => {
    expect(promptVersion()).toMatch(/^[0-9a-f]{12}$/)
    expect(promptVersion()).toBe(promptVersion())
  })

  it("changes when a prompt changes", () => {
    expect(fingerprintPrompts([{ system: "a", user: "b" }])).not.toBe(fingerprintPrompts([{ system: "a", user: "c" }]))
  })
})

describe("configuredGenerationModel", () => {
  it("reads the configured model", () => {
    expect(configuredGenerationModel({ AI_PROVIDER: "openai", AI_MODEL: "m1" })).toBe("m1")
    expect(configuredGenerationModel({})).toBe("gpt-6-luna")
  })

  it("reports the Anthropic model when MiniMax hands a PDF to it", () => {
    expect(configuredGenerationModel({ AI_PROVIDER: "minimax", AI_MODEL: "mm" }, true)).toBe("mm")
    expect(configuredGenerationModel({ AI_PROVIDER: "minimax" }, true)).toBe("claude-opus-4-5")
  })
})

describe("estimateCostUsd", () => {
  it("prices input, cached input and output", () => {
    const cost = estimateCostUsd("gpt-6-luna", {
      inputTokens: 200_000,
      cachedInputTokens: 100_000,
      outputTokens: 100_000
    })
    expect(cost).toBeCloseTo(0.01 + 0.001 + 0.05, 8)
  })

  it("applies long-prompt rates", () => {
    expect(estimateCostUsd("gpt-6-luna", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(0.95, 8)
  })

  it("is undefined for an unpriced model", () => {
    expect(estimateCostUsd("unknown", { inputTokens: 10 })).toBeUndefined()
  })
})
