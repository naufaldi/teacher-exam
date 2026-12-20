import { afterEach, describe, expect, it, vi } from "vitest"
import { assertSessionSecretLength } from "../session-secret"

describe("assertSessionSecretLength", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("throws when SESSION_SECRET is shorter than 32 characters", () => {
    vi.stubEnv("SESSION_SECRET", "too-short")
    expect(() => assertSessionSecretLength()).toThrow(/SESSION_SECRET/)
  })

  it("accepts a 32-character SESSION_SECRET", () => {
    vi.stubEnv("SESSION_SECRET", "a".repeat(32))
    expect(() => assertSessionSecretLength()).not.toThrow()
  })
})
