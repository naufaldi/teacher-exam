import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { resolveSqliteFilename } from "../sqlite-path.js"

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "teacher-exam-path-"))
}

describe("resolveSqliteFilename", () => {
  test("resolves a file: URL relative to the working directory", () => {
    const dir = scratch()
    expect(resolveSqliteFilename("file:./data/app.sqlite", dir)).toBe(join(dir, "data", "app.sqlite"))
  })

  test.each([
    "postgresql://school_exam:secret@db:5432/school_exam",
    "postgres://user@localhost/db",
    "https://example.com/app.sqlite"
  ])("rejects the network URL %s without creating anything", (url) => {
    const dir = scratch()
    expect(() => resolveSqliteFilename(url, dir)).toThrow(/SQLite file path/)
    expect(existsSync(join(dir, "postgresql:"))).toBe(false)
    expect(existsSync(join(dir, "postgres:"))).toBe(false)
    expect(existsSync(join(dir, "https:"))).toBe(false)
  })

  test("rejects an empty value", () => {
    expect(() => resolveSqliteFilename("  ", scratch())).toThrow(/SQLite file path/)
  })

  test("refuses a missing file when an existing database is required", () => {
    const dir = scratch()
    expect(() => resolveSqliteFilename("file:./data/app.sqlite", dir, { requireExisting: true }))
      .toThrow(/does not exist/)
    expect(existsSync(join(dir, "data"))).toBe(false)
  })
})
