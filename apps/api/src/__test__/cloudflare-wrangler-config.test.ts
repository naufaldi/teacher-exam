import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"

const repoRoot = join(process.cwd(), "../..")

describe("Cloudflare deploy config", () => {
  test("wrangler config binds D1 and does not embed secrets", () => {
    const configPath = join(repoRoot, "wrangler.jsonc")
    expect(existsSync(configPath)).toBe(true)
    const source = readFileSync(configPath, "utf8")
    expect(source).toContain("d1_databases")
    expect(source).toContain("teacher-exam")
    expect(source).not.toMatch(/SESSION_SECRET\s*[:=]\s*["'][^"']+["']/)
    expect(source).not.toContain("postgresql://")
  })
})
