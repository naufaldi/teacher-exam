import Database from "better-sqlite3"
import { spawnSync } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { beforeAll, describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const repoRoot = resolve(packageRoot, "../..")
const wranglerBin = join(repoRoot, "node_modules/.bin/wrangler")
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "true" }

let persist: string
let source: string

function migrateLocal(): void {
  const migrate = spawnSync(
    wranglerBin,
    ["d1", "migrations", "apply", "teacher-exam", "--local", "--persist-to", persist],
    { cwd: repoRoot, encoding: "utf8", env }
  )
  expect(migrate.status, migrate.stderr).toBe(0)
}

function runLoad(): { status: number | null; output: string } {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx/esm",
      "src/d1-load-cli.ts",
      source,
      "--database",
      "teacher-exam",
      "--local",
      "--persist-to",
      persist
    ],
    { cwd: packageRoot, encoding: "utf8", env }
  )
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

function localRows(sql: string): Array<Record<string, unknown>> {
  const result = spawnSync(
    wranglerBin,
    ["d1", "execute", "teacher-exam", "--local", "--persist-to", persist, "--json", "--command", sql],
    { cwd: repoRoot, encoding: "utf8", env }
  )
  expect(result.status, result.stderr).toBe(0)
  return (JSON.parse(result.stdout) as Array<{ results: Array<Record<string, unknown>> }>)[0]!.results
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "teacher-exam-d1-cli-"))
  persist = join(dir, "state")
  source = join(dir, "verified.sqlite")
  await applySqliteMigrations(source)
  const db = new Database(source)
  db.prepare(
    "INSERT INTO user (id, name, email, email_verified, username, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)"
  ).run("u-1", "Bu Sari O'Neil", "sari@example.test", "sari", 1772328600123, 1772409600000)
  db.prepare(
    "INSERT INTO exams (id, user_id, title, grade, difficulty, topics, is_public, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run("e-1", "u-1", "Ulangan Pecahan", 5, "sedang", "[\"Pecahan\"]", 1, 1772500923004, 1772500923004)
  db.close()
  migrateLocal()
}, 120_000)

describe("db:d1-load against a local D1 database", () => {
  test("loads every row once and refuses to run again", () => {
    const first = runLoad()
    expect(first.status, first.output).toBe(0)
    expect(first.output).toContain("d1 load ok -> teacher-exam local")
    expect(localRows("SELECT id, user_id, title, is_public FROM exams")).toEqual([
      { id: "e-1", user_id: "u-1", title: "Ulangan Pecahan", is_public: 1 }
    ])
    expect(localRows("SELECT id, name, created_at FROM user")).toEqual([
      { id: "u-1", name: "Bu Sari O'Neil", created_at: 1772328600123 }
    ])

    const second = runLoad()
    expect(second.status).not.toBe(0)
    expect(second.output).toContain("refusing to load into a D1 database that already holds data")
    expect(second.output).toContain("user has 1 row(s)")
    expect(second.output).toContain("exams has 1 row(s)")
    expect(localRows("SELECT count(*) AS n FROM exams")).toEqual([{ n: 1 }])
  }, 120_000)

  test("refuses a target that holds a table the source lacks, even one the source never mentions", () => {
    persist = join(mkdtempSync(join(tmpdir(), "teacher-exam-d1-cli-extra-")), "state")
    migrateLocal()
    localRows("CREATE TABLE admin_audit_log (id text PRIMARY KEY, action text NOT NULL)")
    localRows("INSERT INTO admin_audit_log (id, action) VALUES ('a-1', 'existing')")

    const load = runLoad()

    expect(load.status).not.toBe(0)
    expect(load.output).toContain("target D1 has tables the source lacks: admin_audit_log")
    expect(localRows("SELECT count(*) AS n FROM user")).toEqual([{ n: 0 }])
  }, 120_000)
})
