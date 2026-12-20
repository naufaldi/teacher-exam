import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"

const migrationsDir = join(process.cwd(), "src/migrations")

describe("SQLite baseline migration", () => {
  test("ships a SQLite journal and baseline SQL", () => {
    const journal = JSON.parse(readFileSync(join(migrationsDir, "meta/_journal.json"), "utf8")) as {
      dialect: string
      entries: Array<{ tag: string }>
    }
    expect(journal.dialect).toBe("sqlite")
    expect(journal.entries.length).toBeGreaterThan(0)

    const sqlFiles = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql"))
    expect(sqlFiles.length).toBeGreaterThan(0)

    const baseline = readFileSync(join(migrationsDir, sqlFiles[0]!), "utf8")
    expect(baseline).toContain("CREATE TABLE `user`")
    expect(baseline).toContain("CREATE TABLE `exams`")
    expect(baseline).toContain("CREATE TABLE `rate_limit_counters`")
    expect(baseline).not.toContain("CREATE TYPE")
    expect(baseline).not.toContain("jsonb")
    expect(baseline).not.toContain("gen_random_uuid")
  })
})
