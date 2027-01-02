import { afterEach, expect, it, vi } from "vitest"
import { buildGenerateBody, hasProviderKeys, parseSmokeArgs, resolveProviderMatrix } from "../ai-provider-smoke.js"

afterEach(() => vi.unstubAllEnvs())

it("reads smoke options, skips placeholder keys and sends a minimal request", () => {
  expect(parseSmokeArgs(["--dry-run", "--strict", "--provider", "openai"])).toEqual({
    dryRun: true,
    strict: true,
    provider: "openai"
  })
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-REPLACE_ME")
  expect(hasProviderKeys("anthropic")).toBe(false)
  expect(resolveProviderMatrix(null)).toEqual(["anthropic", "minimax", "openai"])
  expect(buildGenerateBody()).toMatchObject({ totalSoal: 2, subject: "ipas" })
})
