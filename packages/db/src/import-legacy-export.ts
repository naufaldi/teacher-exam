import Database from "better-sqlite3"
import { createReadStream, existsSync, linkSync, rmSync } from "node:fs"
import { createInterface } from "node:readline"
import { applySqliteMigrations } from "./apply-sqlite-migrations"
import { resolveSqliteFilename } from "./sqlite-path"

export interface LegacyImportReport {
  readonly target: string
  readonly counts: Record<string, number>
}

type Manifest = Record<string, Record<string, string>>

interface TargetColumn {
  readonly name: string
  readonly type: string
}

const skippedTables = new Set([
  "__drizzle_migrations",
  "admin_audit_log",
  "generation_outcomes",
  "file_deletions",
  "question_quality_events"
])

function fail(message: string): never {
  throw new Error(`legacy import: ${message}`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isJsonType(sourceType: string): boolean {
  return sourceType === "json" || sourceType === "jsonb" || sourceType === "ARRAY" || sourceType.startsWith("_")
}

function timestampMillis(value: unknown, where: string): number {
  if (typeof value !== "string") fail(`${where} is not a timestamp string`)
  const withZone = /(Z|[+-]\d{2}(:?\d{2})?)$/.test(value) ? value : `${value}Z`
  const millis = Date.parse(withZone.replace(/(\.\d{3})\d+/, "$1"))
  if (Number.isNaN(millis)) fail(`${where} has an unparseable timestamp ${JSON.stringify(value)}`)
  return millis
}

function convert(value: unknown, sourceType: string, target: TargetColumn, where: string): unknown {
  if (value === null || value === undefined) return null
  if (isJsonType(sourceType)) return JSON.stringify(value)
  if (sourceType === "boolean") {
    if (typeof value !== "boolean") fail(`${where} is not a boolean`)
    return value ? 1 : 0
  }
  if (sourceType.startsWith("timestamp")) {
    if (target.type !== "INTEGER") fail(`${where} is a timestamp but the SQLite column is ${target.type}`)
    return timestampMillis(value, where)
  }
  if (typeof value === "object") fail(`${where} holds an object for source type ${sourceType}`)
  return value
}

function readTargetSchema(sqlite: Database.Database): Map<string, Map<string, TargetColumn>> {
  const tables = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all() as Array<{ name: string }>
  const schema = new Map<string, Map<string, TargetColumn>>()
  for (const { name } of tables) {
    if (skippedTables.has(name)) continue
    const columns = sqlite.prepare(`PRAGMA table_info(${JSON.stringify(name)})`).all() as Array<TargetColumn>
    schema.set(
      name,
      new Map(columns.map((column) => [column.name, { name: column.name, type: column.type.toUpperCase() }]))
    )
  }
  return schema
}

function checkManifest(manifest: Manifest, schema: Map<string, Map<string, TargetColumn>>): void {
  const source = new Set(Object.keys(manifest))
  const missing = [...schema.keys()].filter((name) => !source.has(name))
  const extra = [...source].filter((name) => !schema.has(name))
  if (missing.length > 0) fail(`export lacks tables: ${missing.join(", ")}`)
  if (extra.length > 0) fail(`export has tables SQLite cannot hold: ${extra.join(", ")}`)
  for (const [table, columns] of Object.entries(manifest)) {
    const target = schema.get(table)
    const unknown = Object.keys(columns).filter((column) => !target?.has(column))
    if (unknown.length > 0) {
      fail(`${table} has columns SQLite cannot hold: ${unknown.map((c) => `${table}.${c}`).join(", ")}`)
    }
  }
}

function quote(identifier: string): string {
  return `"${identifier.replace(/"/g, "\"\"")}"`
}

async function load(exportPath: string, sqlite: Database.Database): Promise<Record<string, number>> {
  const schema = readTargetSchema(sqlite)
  const lines = createInterface({ input: createReadStream(exportPath, "utf8"), crlfDelay: Infinity })
  let manifest: Manifest | undefined
  let expected: Record<string, number> | undefined
  const seen: Record<string, number> = {}
  const inserts = new Map<string, { columns: Array<string>; statement: Database.Statement }>()
  const gradedStudentSessions = new Set<string>()
  let lineNumber = 0
  for await (const text of lines) {
    lineNumber += 1
    if (text.trim() === "") continue
    if (expected !== undefined) fail(`unexpected data after the counts line at line ${lineNumber}`)
    let line: unknown
    try {
      line = JSON.parse(text)
    } catch {
      fail(`line ${lineNumber} is not JSON`)
    }
    if (!isRecord(line)) fail(`line ${lineNumber} is not an object`)
    if (manifest === undefined) {
      if (line["kind"] !== "manifest" || line["format"] !== 1 || !isRecord(line["columns"])) {
        fail("the first line must be a format 1 manifest")
      }
      manifest = line["columns"] as Manifest
      checkManifest(manifest, schema)
      for (const table of Object.keys(manifest)) seen[table] = 0
      continue
    }
    if (line["kind"] === "counts") {
      if (!isRecord(line["counts"])) fail("counts line is malformed")
      expected = line["counts"] as Record<string, number>
      continue
    }
    if (line["kind"] !== "row" || typeof line["table"] !== "string" || !isRecord(line["row"])) {
      fail(`line ${lineNumber} is not a row`)
    }
    const table = line["table"]
    const sourceColumns = manifest[table]
    const targetColumns = schema.get(table)
    if (sourceColumns === undefined || targetColumns === undefined) fail(`row for unknown table ${table}`)
    const record = line["row"]
    if (table === "session_results") {
      const studentSession = String(record["session_student_id"])
      if (gradedStudentSessions.has(studentSession)) {
        fail(
          `session_results has more than one result for session student ${studentSession}; resolve the duplicates in Postgres before the cutover`
        )
      }
      gradedStudentSessions.add(studentSession)
    }
    for (const key of Object.keys(record)) {
      if (sourceColumns[key] === undefined) fail(`row has column ${table}.${key} missing from the manifest`)
    }
    let insert = inserts.get(table)
    if (insert === undefined) {
      const columns = Object.keys(sourceColumns)
      const sql = `INSERT INTO ${quote(table)} (${columns.map(quote).join(", ")}) VALUES (${
        columns.map(() => "?").join(", ")
      })`
      insert = { columns, statement: sqlite.prepare(sql) }
      inserts.set(table, insert)
    }
    const values = insert.columns.map((column) => {
      const target = targetColumns.get(column)
      if (target === undefined) fail(`${table}.${column} is missing in SQLite`)
      return convert(record[column], sourceColumns[column] ?? "", target, `${table}.${column}`)
    })
    insert.statement.run(values)
    seen[table] = (seen[table] ?? 0) + 1
  }
  if (manifest === undefined) fail("export is empty")
  if (expected === undefined) fail("export is incomplete: no counts line")
  for (const table of Object.keys(manifest)) {
    const want = expected[table]
    if (typeof want !== "number") fail(`counts line lacks ${table}`)
    if (seen[table] !== want) fail(`${table}: export snapshot counted ${want} rows but ${seen[table]} were read`)
    const stored = sqlite.prepare(`SELECT count(*) AS n FROM ${quote(table)}`).get() as { n: number }
    if (stored.n !== want) fail(`${table}: ${want} rows expected, SQLite holds ${stored.n}`)
  }
  return seen
}

function verify(sqlite: Database.Database): void {
  const violations = sqlite.prepare("PRAGMA foreign_key_check").all() as Array<{ table: string; parent: string }>
  if (violations.length > 0) {
    const first = violations[0]
    fail(`${violations.length} foreign key violation(s), first ${first?.table} -> ${first?.parent}`)
  }
  const integrity = sqlite.prepare("PRAGMA integrity_check").get() as { integrity_check: string }
  if (integrity.integrity_check !== "ok") fail(`integrity check failed: ${integrity.integrity_check}`)
}

export async function importLegacyExport(exportPath: string, databaseUrl: string): Promise<LegacyImportReport> {
  const target = resolveSqliteFilename(databaseUrl)
  if (target === ":memory:") fail("target must be a file")
  if (existsSync(target)) fail(`refusing to overwrite existing database ${target}`)
  if (!existsSync(exportPath)) fail(`export ${exportPath} not found`)
  const staging = `${target}.importing-${process.pid}-${Date.now()}`
  try {
    await applySqliteMigrations(staging)
    const sqlite = new Database(staging)
    let counts: Record<string, number>
    try {
      sqlite.pragma("foreign_keys = OFF")
      sqlite.exec("BEGIN IMMEDIATE")
      try {
        counts = await load(exportPath, sqlite)
        verify(sqlite)
        sqlite.exec("COMMIT")
      } catch (error) {
        sqlite.exec("ROLLBACK")
        throw error
      }
      verify(sqlite)
    } finally {
      sqlite.close()
    }
    try {
      linkSync(staging, target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") fail(`refusing to overwrite existing database ${target}`)
      throw error
    }
    return { target, counts }
  } finally {
    rmSync(staging, { force: true })
    rmSync(`${staging}-journal`, { force: true })
  }
}
