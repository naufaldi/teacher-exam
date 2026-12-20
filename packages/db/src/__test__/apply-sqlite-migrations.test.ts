import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"

describe("applySqliteMigrations", () => {
  test("creates auth and exam tables on an empty SQLite file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "teacher-exam-sqlite-"))
    const dbPath = join(dir, "app.sqlite")
    const tables = await applySqliteMigrations(dbPath)

    expect(tables).toEqual(expect.arrayContaining([
      "user",
      "session",
      "account",
      "verification",
      "exams",
      "questions",
      "rate_limit_counters"
    ]))
  })
})
