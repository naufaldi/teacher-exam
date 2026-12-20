import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"

describe("SQLite query dialect", () => {
  test("exam question counts do not use Postgres integer casts", () => {
    const source = readFileSync(join(process.cwd(), "src/api/handlers/exams.ts"), "utf8")
    expect(source).not.toContain("count(*)::int")
    expect(source).toContain("count(*)")
  })

  test("bank topic filter uses SQLite JSON membership", () => {
    const source = readFileSync(join(process.cwd(), "src/api/services/bank-service.ts"), "utf8")
    expect(source).not.toContain("@>")
    expect(source).not.toContain("::jsonb")
    expect(source).toContain("json_each")
  })

  test("persisted rate limits do not open a Postgres pool", () => {
    const source = readFileSync(join(process.cwd(), "src/api/lib/rate-limit-core.ts"), "utf8")
    expect(source).not.toContain("from \"pg\"")
    expect(source).not.toContain("::jsonb")
    expect(source).not.toContain("FOR UPDATE")
  })
})
