import Database from "better-sqlite3"
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"

const shipped = resolve(process.cwd(), "src/migrations")
const journal = JSON.parse(readFileSync(join(shipped, "meta", "_journal.json"), "utf8")) as {
  entries: Array<{ tag: string; when: number }>
}
const tags = journal.entries.map((entry) => entry.tag)
const CODE_UNIQUE = "0004_session_code_unique_and_query_indexes"
let root: string
let file: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "teacher-exam-unique-"))
  file = join(root, "db.sqlite")
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function withDb<A>(use: (db: Database.Database) => A): A {
  const db = new Database(file)
  db.pragma("foreign_keys = ON")
  try {
    return use(db)
  } finally {
    db.close()
  }
}
const column = (sql: string) => withDb((db) => db.prepare(sql).pluck().all())
const codeIndexes = () =>
  column(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'exam_sessions' AND name LIKE '%session_code%'"
  )

/** Migrates up to, but excluding, `tag`, seeds two teachers and returns how many migrations ran. */
async function seedBefore(tag: string, secondCode: string): Promise<number> {
  const cut = tags.indexOf(tag)
  expect(cut).toBeGreaterThan(0)
  const entries = journal.entries.slice(0, cut)
  const folder = join(root, "before")
  mkdirSync(join(folder, "meta"), { recursive: true })
  for (const entry of entries) copyFileSync(join(shipped, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  await applySqliteMigrations(file, { migrationsFolder: folder })
  withDb((db) =>
    db.exec(`
      INSERT INTO user (id, name, email, username) VALUES ('u-1', 'Sari', 'sari@example.test', 'sari'),
        ('u-2', 'Budi', 'budi@example.test', 'budi');
      INSERT INTO classes (id, user_id, name) VALUES ('c-1', 'u-1', '5A'), ('c-2', 'u-2', '6B');
      INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('e-1', 'u-1', 'UH', 5, 'sedang', 'final'),
        ('e-2', 'u-2', 'PTS', 6, 'sedang', 'final');
      INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status) VALUES
        ('s-1', 'e-1', 'c-1', 'ABC123', 1, 2, 'open'), ('s-2', 'e-2', 'c-2', '${secondCode}', 1, 2, 'open'),
        ('s-3', 'e-1', 'c-1', 'XYZ789', 1, 2, 'open');
    `)
  )
  return cut
}

async function expectBlockedUpgrade(applied: number, column: string) {
  const failure = await applySqliteMigrations(file).then(() => undefined, (error: unknown) => error)
  expect(String((failure as { cause?: unknown } | undefined)?.cause)).toContain(`UNIQUE constraint failed: ${column}`)
  expect(withDb((db) => db.prepare("SELECT count(*) FROM __drizzle_migrations").pluck().get())).toBe(applied)
}

describe("uniqueness migrations", () => {
  test("the journal lists every migration after the one before it, so the migrator never skips one", () => {
    expect(journal.entries.filter((entry, i) => i > 0 && entry.when <= journal.entries[i - 1]!.when)).toEqual([])
    const at = tags.indexOf("0003_generation_indexes")
    expect(at).toBeGreaterThanOrEqual(0)
    expect(tags.slice(at, at + 2)).toEqual(["0003_generation_indexes", CODE_UNIQUE])
  })

  test("a shared session code stops the upgrade and leaves every record in place", async () => {
    const applied = await seedBefore(CODE_UNIQUE, "ABC123")
    await expectBlockedUpgrade(applied, "exam_sessions.session_code")
    expect(column("SELECT id || ':' || session_code FROM exam_sessions ORDER BY id")).toEqual([
      "s-1:ABC123",
      "s-2:ABC123",
      "s-3:XYZ789"
    ])
    expect(codeIndexes()).toEqual(["exam_sessions_session_code_idx"])
  })

  test("distinct session codes upgrade in place and then reject a taken code", async () => {
    await seedBefore(CODE_UNIQUE, "DEF456")
    await applySqliteMigrations(file)
    expect(() => withDb((db) => db.exec("UPDATE exam_sessions SET session_code = 'ABC123' WHERE id = 's-2'")))
      .toThrow(/UNIQUE constraint failed: exam_sessions\.session_code/)
    expect(column("SELECT id FROM exam_sessions ORDER BY id")).toEqual(["s-1", "s-2", "s-3"])
    expect(codeIndexes()).toEqual(["exam_sessions_session_code_unique"])
  })

  test("duplicate results stop the upgrade after a backup and remove nothing", async () => {
    const applied = await seedBefore("0001_session_results_unique_student", "DEF456")
    withDb((db) =>
      db.exec(`
        INSERT INTO session_students (id, session_id, student_name, token) VALUES ('ss-1', 's-1', 'Ani', 't-1'),
          ('ss-2', 's-1', 'Siti', 't-2');
        INSERT INTO session_results (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count, graded_status, created_at) VALUES
          ('r-1', 'ss-1', 's-1', 'e-1', 'Ani', 60, 0, 10, 'auto', 1000),
          ('r-2', 'ss-1', 's-1', 'e-1', 'Ani', 60, 0, 10, 'auto', 1001),
          ('r-3', 'ss-2', 's-1', 'e-1', 'Siti', 40, 0, 10, 'auto', 1000),
          ('r-4', 'ss-2', 's-1', 'e-1', 'Siti', 90, 0, 10, 'manual', 2000);
      `)
    )
    await expectBlockedUpgrade(applied, "session_results.session_student_id")
    expect(column("SELECT id FROM session_results ORDER BY id")).toEqual(["r-1", "r-2", "r-3", "r-4"])
    expect(readdirSync(root).some((name) => name.startsWith("db.sqlite.pre-migrate-"))).toBe(true)
  })
})
