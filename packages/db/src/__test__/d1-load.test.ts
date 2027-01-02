import Database from "better-sqlite3"
import { spawnSync } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { beforeEach, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"
import { assertEmptyTarget, assertSameCounts, buildD1LoadPlan, renderD1LoadSql } from "../d1-load.js"

const NAME = "Bu Sari O'Neil Ñandú 😀"
const TITLE = "Ulangan \"Pecahan\"\nBab 2"
let dir: string
let source: string

function withDb<A>(path: string, use: (db: Database.Database) => A): A {
  const db = new Database(path)
  db.pragma("foreign_keys = ON")
  try {
    return use(db)
  } finally {
    db.close()
  }
}
const rows = (path: string, table: string) =>
  withDb(path, (db) => db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all())

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "teacher-exam-d1-load-"))
  source = join(dir, "verified.sqlite")
  await applySqliteMigrations(source)
  withDb(source, (db) => {
    db.prepare(
      "INSERT INTO user (id, name, email, email_verified, username, grades_taught, created_at, updated_at) VALUES ('u-1', ?, 'sari@example.test', 1, 'sari', '[4,5]', 1772328600123, 1772409600000)"
    ).run(NAME)
    db.prepare(
      "INSERT INTO exams (id, user_id, title, grade, difficulty, topics, is_public, exam_date, created_at, updated_at) VALUES ('e-1', 'u-1', ?, 5, 'sedang', '[\"Pecahan\"]', 1, '2026-04-10', 1772500923004, 1772500923004)"
    ).run(TITLE)
    db.exec("INSERT INTO classes (id, user_id, name, grade) VALUES ('c-1', 'u-1', '5A', 5)")
  })
})

test("reproduces every row in an empty migrated database that enforces foreign keys", async () => {
  const target = join(dir, "target.sqlite")
  await applySqliteMigrations(target)
  const plan = buildD1LoadPlan(source)
  withDb(target, (db) => db.exec(renderD1LoadSql(plan)))

  expect(plan.counts).toMatchObject({ user: 1, exams: 1, classes: 1, questions: 0, session_results: 0 })
  expect(plan.counts).not.toHaveProperty("__drizzle_migrations")
  expect(rows(target, "user")).toMatchObject([{ name: NAME, email_verified: 1, created_at: 1772328600123 }])
  expect(rows(target, "exams")).toMatchObject([{ id: "e-1", user_id: "u-1", title: TITLE, is_public: 1 }])
  for (const table of Object.keys(plan.counts)) expect(rows(target, table)).toEqual(rows(source, table))
})

test.each<[Record<string, number>, Record<string, number>, string]>([
  [
    { user: 0, exams: 0 },
    { user: 1, exams: 0 },
    "refusing to load into a D1 database that already holds data: user has 1 row(s)"
  ],
  [{ user: 0 }, { user: 0, admin_audit_log: 1 }, "target D1 has tables the source lacks: admin_audit_log"],
  [{ user: 0 }, { user: 0, admin_audit_log: 0 }, "target D1 has tables the source lacks: admin_audit_log"],
  [{ user: 0, exams: 0 }, { user: 0 }, "target D1 lacks tables: exams; apply the D1 migrations first"]
])("refuses target %#", (expected, target, error) => {
  expect(() => assertEmptyTarget(expected, target)).toThrow(error)
})

test("stops on a row larger than a D1 statement and reports differing counts", () => {
  withDb(source, (db) => db.prepare("UPDATE exams SET title = ?").run("x".repeat(120_000)))
  expect(() => buildD1LoadPlan(source)).toThrow("exams row e-1 needs a")
  expect(() => assertSameCounts({ user: 2, exams: 1 }, { user: 1, exams: 1 })).toThrow(
    "user: source has 2 row(s), D1 has 1"
  )
})

test("db:d1-load refuses a stray table, loads every row once and refuses to run again", () => {
  const repoRoot = resolve(process.cwd(), "../..")
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "true" }
  const target = ["--local", "--persist-to", join(dir, "state")]
  const wrangler = (...args: Array<string>) => {
    const [command, ...rest] = args
    const result = spawnSync(join(repoRoot, "node_modules/.bin/wrangler"), [
      "d1",
      ...command!.split(" "),
      "teacher-exam",
      ...target,
      ...rest
    ], { cwd: repoRoot, encoding: "utf8", env })
    expect(result.status, result.stderr).toBe(0)
    return result.stdout
  }
  const localRows = (sql: string) =>
    (JSON.parse(wrangler("execute", "--json", "--command", sql)) as Array<{ results: Array<unknown> }>).at(-1)!.results
  const load = () => {
    const args = ["--import", "tsx/esm", "src/d1-load-cli.ts", source, "--database", "teacher-exam", ...target]
    const result = spawnSync(process.execPath, args, { encoding: "utf8", env })
    return { status: result.status, output: `${result.stdout}${result.stderr}` }
  }

  wrangler("migrations apply")
  localRows("CREATE TABLE stray_notes (id text PRIMARY KEY); INSERT INTO stray_notes VALUES ('n-1')")
  const stray = load()
  expect(stray.status).not.toBe(0)
  expect(stray.output).toContain("target D1 has tables the source lacks: stray_notes")
  expect(localRows("DROP TABLE stray_notes; SELECT count(*) AS n FROM user")).toEqual([{ n: 0 }])

  const first = load()
  expect(first.status, first.output).toBe(0)
  expect(first.output).toContain("d1 load ok -> teacher-exam local")
  expect(
    localRows(
      "SELECT exams.id, user_id, title, is_public, name, user.created_at FROM exams JOIN user ON user.id = user_id"
    )
  ).toEqual([{ id: "e-1", user_id: "u-1", title: TITLE, is_public: 1, name: NAME, created_at: 1772328600123 }])

  const second = load()
  expect(second.status).not.toBe(0)
  expect(second.output).toContain("refusing to load into a D1 database that already holds data")
  expect(second.output).toContain("user has 1 row(s)")
  expect(second.output).toContain("exams has 1 row(s)")
  expect(localRows("SELECT count(*) AS n FROM exams")).toEqual([{ n: 1 }])
}, 240_000)
