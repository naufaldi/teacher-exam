import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { assertEmptyTarget, assertSameCounts, buildD1LoadPlan, countQuery, renderD1LoadSql } from "./d1-load"

const usage =
  "usage: db:d1-load <verified.sqlite> --database <name> [--env <staging|production>] (--local [--persist-to <dir>] | --remote)"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..")

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    database: { type: "string" },
    env: { type: "string" },
    local: { type: "boolean", default: false },
    remote: { type: "boolean", default: false },
    "persist-to": { type: "string" }
  }
})

const sqlitePath = positionals[0]
const database = values.database
if (sqlitePath === undefined || database === undefined || values.local === values.remote) {
  console.error(usage)
  process.exit(2)
}

const target = [
  ...(values.env === undefined ? [] : ["--env", values.env]),
  ...(values.remote ? ["--remote"] : ["--local"]),
  ...(values["persist-to"] === undefined ? [] : ["--persist-to", resolve(values["persist-to"])])
]

function wrangler(args: Array<string>): string {
  return execFileSync(
    process.env["WRANGLER_BIN"] ?? join(repoRoot, "node_modules/.bin/wrangler"),
    ["d1", "execute", database!, "--config", join(repoRoot, "wrangler.jsonc"), ...target, ...args],
    { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
  )
}

function query<T>(sql: string): Array<T> {
  const parsed = JSON.parse(wrangler(["--json", "--command", sql])) as Array<{ results?: Array<T> }>
  return parsed.flatMap((result) => result.results ?? [])
}

function targetCounts(tables: ReadonlyArray<string>): Record<string, number> {
  const existing = new Set(
    query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((row) => row.name)
  )
  const present = tables.filter((table) => existing.has(table))
  if (present.length === 0) return {}
  return Object.fromEntries(query<{ name: string; n: number }>(countQuery(present)).map((row) => [row.name, row.n]))
}

const plan = buildD1LoadPlan(resolve(sqlitePath))
const where = `${database}${values.env === undefined ? "" : ` (env ${values.env})`} ${
  values.remote ? "remote" : "local"
}`
console.log(`source ${sqlitePath}: ${plan.statements.length} rows in ${plan.tables.length} tables`)

assertEmptyTarget(plan.counts, targetCounts(plan.tables))

const work = mkdtempSync(join(tmpdir(), "teacher-exam-d1-load-"))
const sqlFile = join(work, "load.sql")
try {
  writeFileSync(sqlFile, renderD1LoadSql(plan), { mode: 0o600 })
  wrangler(["--yes", "--file", sqlFile])
} catch (error) {
  console.error(
    `d1 load failed while writing ${where}. The source SQLite file and Postgres are unchanged. ` +
      "Delete and recreate this D1 database, apply the migrations, then rerun."
  )
  throw error
} finally {
  rmSync(work, { recursive: true, force: true })
}

const loaded = targetCounts(plan.tables)
assertSameCounts(plan.counts, loaded)
const violations = query<Record<string, unknown>>("PRAGMA foreign_key_check")
if (violations.length > 0) {
  throw new Error(`d1 load: ${violations.length} foreign key violation(s) in ${where}`)
}
for (const table of plan.tables) {
  console.log(`${table}\t${loaded[table]}`)
}
console.log(`d1 load ok -> ${where}`)
