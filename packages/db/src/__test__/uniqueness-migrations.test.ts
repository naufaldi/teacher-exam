import Database from "better-sqlite3"
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"
import { resolveSqliteFilename } from "../sqlite-path.js"

const shipped = resolve(process.cwd(), "src/migrations")
const journal = JSON.parse(readFileSync(join(shipped, "meta", "_journal.json"), "utf8")) as {
  dialect: string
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

function partialMigrations(entries: typeof journal.entries, extra: Record<string, string> = {}): string {
  const folder = join(root, "before")
  mkdirSync(join(folder, "meta"), { recursive: true })
  for (const entry of entries) copyFileSync(join(shipped, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  const added = Object.entries(extra).map(([tag, sql], i) => {
    writeFileSync(join(folder, `${tag}.sql`), sql)
    return { ...entries[0]!, idx: entries.length + i, tag, when: entries.at(-1)!.when + 1 }
  })
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: [...entries, ...added] }))
  return folder
}

/** Migrates up to, but excluding, `tag`, seeds two teachers and returns how many migrations ran. */
async function seedBefore(tag: string, secondCode: string): Promise<number> {
  const cut = tags.indexOf(tag)
  expect(cut).toBeGreaterThan(0)
  await applySqliteMigrations(file, { migrationsFolder: partialMigrations(journal.entries.slice(0, cut)) })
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

describe("SQLite location and migrations", () => {
  test("resolves file URLs and rejects network URLs, empty values and missing required files", async () => {
    for (
      const url of [
        "postgresql://school_exam:secret@db:5432/school_exam",
        "postgres://user@localhost/db",
        "https://example.com/app.sqlite",
        "  "
      ]
    ) {
      expect(() => resolveSqliteFilename(url, root)).toThrow(/SQLite file path/)
    }
    expect(() => resolveSqliteFilename("file:./data/app.sqlite", root, { requireExisting: true }))
      .toThrow(/does not exist/)
    await expect(applySqliteMigrations(join(root, "data", "app.sqlite"), { requireExisting: true }))
      .rejects.toThrow(/does not exist/)
    expect(readdirSync(root)).toEqual([])
    expect(resolveSqliteFilename("file:./data/app.sqlite", root)).toBe(join(root, "data", "app.sqlite"))
  })

  test("creates the schema, skips backups when current, and rolls back a failed migration after a backup", async () => {
    const created = await applySqliteMigrations(file)
    expect(created.tables).toEqual(
      expect.arrayContaining([
        "user",
        "session",
        "account",
        "verification",
        "exams",
        "questions",
        "rate_limit_counters"
      ])
    )
    expect(created.backupPath).toBeUndefined()
    expect((await applySqliteMigrations(file, { requireExisting: true })).backupPath).toBeUndefined()
    expect(readdirSync(root)).toEqual(["db.sqlite"])

    withDb((db) =>
      db.exec("INSERT INTO user (id, name, email, username) VALUES ('u-1', 'Sari', 'sari@example.test', 'sari')")
    )
    const broken = partialMigrations(journal.entries, {
      "9999_broken":
        "ALTER TABLE `exams` ADD `broken_column` text;--> statement-breakpoint\nINSERT INTO `missing_table` VALUES (1);"
    })
    await expect(applySqliteMigrations(file, { migrationsFolder: broken })).rejects.toThrow(/missing_table/)
    expect(column("SELECT email FROM user")).toEqual(["sari@example.test"])
    expect(column("SELECT name FROM pragma_table_info('exams')")).not.toContain("broken_column")
    const backups = readdirSync(root).filter((name) => name.includes(".pre-migrate-"))
    expect(backups).toHaveLength(1)
    file = join(root, backups[0]!)
    expect(column("SELECT email FROM user")).toEqual(["sari@example.test"])
  })
})

describe("uniqueness migrations", () => {
  test("the journal lists every migration after the one before it, so the migrator never skips one", () => {
    expect(journal.dialect).toBe("sqlite")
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
