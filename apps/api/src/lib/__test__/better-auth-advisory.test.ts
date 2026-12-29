import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"

const require = createRequire(import.meta.url)

function installedBetterAuthVersion(): string {
  const entry = require.resolve("better-auth")
  const packageJson = join(dirname(entry), "..", "package.json")
  const parsed = JSON.parse(readFileSync(packageJson, "utf8")) as { version: string }
  return parsed.version
}

describe("better-auth advisory floor", () => {
  it("resolves at least 1.7.16, the 2026-11-03 security release", () => {
    const version = installedBetterAuthVersion()
    const parts = version.split(".").map((part) => Number(part))
    const major = parts[0] ?? 0
    const minor = parts[1] ?? 0
    const patch = parts[2] ?? 0
    expect(major).toBe(1)
    expect(minor).toBe(7)
    expect(patch).toBeGreaterThanOrEqual(16)
  })
})
