import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"

describe("better-auth SQLite adapter", () => {
  test("auth module uses the sqlite drizzle provider", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/auth.ts"), "utf8")
    expect(source).toContain("provider: \"sqlite\"")
    expect(source).not.toContain("provider: \"pg\"")
  })

  test("dev seed uses the sqlite drizzle provider", () => {
    const source = readFileSync(join(process.cwd(), "scripts/seed-dev-guru.ts"), "utf8")
    expect(source).toContain("provider: \"sqlite\"")
    expect(source).not.toContain("provider: \"pg\"")
  })
})
