import Database from "better-sqlite3"
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"

const shippedMigrations = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations")

function baselineOnlyFolder(root: string): string {
  const folder = join(root, "baseline")
  mkdirSync(join(folder, "meta"), { recursive: true })
  copyFileSync(join(shippedMigrations, "0000_sqlite_baseline.sql"), join(folder, "0000_sqlite_baseline.sql"))
  writeFileSync(
    join(folder, "meta", "_journal.json"),
    JSON.stringify({
      version: "7",
      dialect: "sqlite",
      entries: [{ idx: 0, version: "6", when: 1797735019862, tag: "0000_sqlite_baseline", breakpoints: true }]
    })
  )
  return folder
}

function seedDuplicateResults(dbPath: string): void {
  const db = new Database(dbPath)
  db.pragma("foreign_keys = ON")
  db.prepare("INSERT INTO user (id, name, email, username) VALUES ('u-1', 'Bu Sari', 'sari@example.test', 'sari')")
    .run()
  db.prepare("INSERT INTO classes (id, user_id, name) VALUES ('c-1', 'u-1', '5A')").run()
  db.prepare(
    "INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('e-1', 'u-1', 'UH', 5, 'sedang', 'final')"
  ).run()
  db.prepare(
    "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status) VALUES ('s-1', 'e-1', 'c-1', 'ABC123', 1, 2, 'closed')"
  ).run()
  db.prepare(
    "INSERT INTO session_students (id, session_id, student_name, token) VALUES ('ss-1', 's-1', 'Budi', 't-1'), ('ss-2', 's-1', 'Siti', 't-2')"
  ).run()
  const result = db.prepare(
    "INSERT INTO session_results (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count, graded_status, created_at) VALUES (?, ?, 's-1', 'e-1', ?, ?, 0, 10, ?, ?)"
  )
  result.run("r-1", "ss-1", "Budi", 60, "auto", 1000)
  result.run("r-2", "ss-1", "Budi", 60, "auto", 1001)
  result.run("r-3", "ss-2", "Siti", 40, "auto", 1000)
  result.run("r-4", "ss-2", "Siti", 90, "manual", 2000)
  db.close()
}

describe("session_results unique student migration", () => {
  test("stops on existing duplicate results and removes nothing", async () => {
    const root = mkdtempSync(join(tmpdir(), "teacher-exam-results-"))
    const dbPath = join(root, "results.sqlite")
    await applySqliteMigrations(dbPath, { migrationsFolder: baselineOnlyFolder(root) })
    seedDuplicateResults(dbPath)

    await expect(applySqliteMigrations(dbPath)).rejects.toThrow(/UNIQUE/)

    const db = new Database(dbPath, { readonly: true })
    const ids = db.prepare("SELECT id FROM session_results ORDER BY id").all()
    const applied = db.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()
    db.close()
    expect(ids).toEqual([{ id: "r-1" }, { id: "r-2" }, { id: "r-3" }, { id: "r-4" }])
    expect(applied).toEqual({ n: 1 })
    expect(readdirSync(root).some((name) => name.startsWith("results.sqlite.pre-migrate-"))).toBe(true)
  })

  test("rejects a second result for the same student once applied", async () => {
    const root = mkdtempSync(join(tmpdir(), "teacher-exam-results-"))
    const dbPath = join(root, "results.sqlite")
    await applySqliteMigrations(dbPath)
    const db = new Database(dbPath)
    db.pragma("foreign_keys = OFF")
    const insert = db.prepare(
      "INSERT INTO session_results (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count) VALUES (?, 'ss-1', 's-1', 'e-1', 'Budi', 10, 1, 10)"
    )
    insert.run("r-1")
    expect(() => insert.run("r-2")).toThrow(/UNIQUE/)
    db.close()
  })
})
