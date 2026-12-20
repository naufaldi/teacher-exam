import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"

describe("SQLite database layer", () => {
  test("DbClient is built from Effect SQLite drizzle", () => {
    const source = readFileSync(join(process.cwd(), "src/api/services/db.ts"), "utf8")
    expect(source).toContain("@effect/sql-drizzle/Sqlite")
    expect(source).not.toContain("@effect/sql-drizzle/Pg")
    expect(source).toContain("SqliteRemoteDatabase")
  })

  test("database spans report sqlite", () => {
    const source = readFileSync(join(process.cwd(), "src/api/telemetry.ts"), "utf8")
    expect(source).toContain("\"db.system\": \"sqlite\"")
    expect(source).not.toContain("\"db.system\": \"postgresql\"")
  })
})
