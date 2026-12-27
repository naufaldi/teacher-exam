import Database from "better-sqlite3"

/** D1 rejects a single SQL statement longer than 100,000 bytes. */
export const D1_MAX_STATEMENT_BYTES = 100_000

const skippedTables = new Set(["__drizzle_migrations", "d1_migrations"])

export interface D1LoadPlan {
  readonly tables: ReadonlyArray<string>
  readonly counts: Record<string, number>
  readonly statements: ReadonlyArray<string>
}

function fail(message: string): never {
  throw new Error(`d1 load: ${message}`)
}

function quote(identifier: string): string {
  return `"${identifier.replace(/"/g, "\"\"")}"`
}

function literal(value: unknown, where: string): string {
  if (value === null || value === undefined) return "NULL"
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail(`${where} holds a non-finite number`)
    return String(value)
  }
  if (typeof value === "bigint") return value.toString()
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`
  if (Buffer.isBuffer(value)) return `X'${value.toString("hex")}'`
  return fail(`${where} holds an unsupported value of type ${typeof value}`)
}

/** Application tables: everything except SQLite, D1 and migration bookkeeping. */
export function isAppTable(name: string): boolean {
  return !name.startsWith("sqlite_") && !name.startsWith("_cf_") && !skippedTables.has(name)
}

function appTables(sqlite: Database.Database): Array<string> {
  const names = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<
    { name: string }
  >
  return names.map((row) => row.name).filter((name) => isAppTable(name))
}

function parentsFirst(sqlite: Database.Database, tables: Array<string>): Array<string> {
  const parents = new Map<string, Set<string>>()
  for (const table of tables) {
    const keys = sqlite.prepare(`PRAGMA foreign_key_list(${quote(table)})`).all() as Array<{ table: string }>
    parents.set(table, new Set(keys.map((key) => key.table).filter((parent) => parent !== table)))
  }
  const ordered: Array<string> = []
  const placed = new Set<string>()
  while (ordered.length < tables.length) {
    const ready = tables.filter((table) =>
      !placed.has(table) && [...(parents.get(table) ?? [])].every((parent) => placed.has(parent))
    )
    if (ready.length === 0) fail(`foreign keys form a cycle among ${tables.filter((t) => !placed.has(t)).join(", ")}`)
    for (const table of ready) {
      ordered.push(table)
      placed.add(table)
    }
  }
  return ordered
}

function verifySource(sqlite: Database.Database): void {
  const integrity = sqlite.prepare("PRAGMA integrity_check").get() as { integrity_check: string }
  if (integrity.integrity_check !== "ok") fail(`source integrity check failed: ${integrity.integrity_check}`)
  const violations = sqlite.prepare("PRAGMA foreign_key_check").all()
  if (violations.length > 0) fail(`source has ${violations.length} foreign key violation(s)`)
}

/**
 * Reads the SQLite file that db:import-legacy verified and turns every row into an INSERT for D1,
 * parents before children. Fails before anything is written if a row cannot be expressed for D1.
 */
export function buildD1LoadPlan(sqlitePath: string): D1LoadPlan {
  const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true })
  try {
    verifySource(sqlite)
    const tables = parentsFirst(sqlite, appTables(sqlite))
    const counts: Record<string, number> = {}
    const statements: Array<string> = []
    for (const table of tables) {
      const columns = (sqlite.prepare(`PRAGMA table_info(${quote(table)})`).all() as Array<{ name: string }>)
        .map((column) => column.name)
      const keyColumn = columns.includes("id") ? "id" : columns[0]
      const prefix = `INSERT INTO ${quote(table)} (${columns.map(quote).join(", ")}) VALUES (`
      let count = 0
      for (const row of sqlite.prepare(`SELECT * FROM ${quote(table)} ORDER BY rowid`).iterate()) {
        const record = row as Record<string, unknown>
        const statement = `${prefix}${
          columns.map((column) => literal(record[column], `${table}.${column}`)).join(", ")
        })`
        const bytes = Buffer.byteLength(statement, "utf8")
        if (bytes > D1_MAX_STATEMENT_BYTES) {
          fail(
            `${table} row ${
              String(record[keyColumn ?? ""])
            } needs a ${bytes}-byte statement; D1 allows ${D1_MAX_STATEMENT_BYTES}`
          )
        }
        statements.push(statement)
        count += 1
      }
      counts[table] = count
    }
    return { tables, counts, statements }
  } finally {
    sqlite.close()
  }
}

export function renderD1LoadSql(plan: D1LoadPlan): string {
  return ["PRAGMA defer_foreign_keys = true;", ...plan.statements.map((statement) => `${statement};`)].join("\n") +
    "\n"
}

/**
 * One count statement per table, for checking a D1 target. Separate statements, because D1 rejects a
 * compound SELECT with many terms.
 */
export function countQuery(tables: ReadonlyArray<string>): string {
  return tables.map((table) => `SELECT '${table.replace(/'/g, "''")}' AS name, count(*) AS n FROM ${quote(table)}`)
    .join("; ")
}

/**
 * The target must have exactly the source's application tables, every one empty. `target` counts every
 * application table that exists in the target database.
 */
export function assertEmptyTarget(expected: Record<string, number>, target: Record<string, number>): void {
  const missing = Object.keys(expected).filter((table) => target[table] === undefined)
  if (missing.length > 0) fail(`target D1 lacks tables: ${missing.join(", ")}; apply the D1 migrations first`)
  const extra = Object.keys(target).filter((table) => expected[table] === undefined)
  if (extra.length > 0) {
    fail(
      `target D1 has tables the source lacks: ${
        extra.join(", ")
      }; build the source and the target from the same migrations`
    )
  }
  const filled = Object.keys(target).filter((table) => (target[table] ?? 0) > 0)
  if (filled.length > 0) {
    fail(
      `refusing to load into a D1 database that already holds data: ${
        filled.map((table) => `${table} has ${target[table]} row(s)`).join(", ")
      }`
    )
  }
}

export function assertSameCounts(source: Record<string, number>, target: Record<string, number>): void {
  const mismatched = Object.keys(source).filter((table) => source[table] !== target[table])
  if (mismatched.length > 0) {
    fail(
      mismatched.map((table) => `${table}: source has ${source[table]} row(s), D1 has ${target[table] ?? 0}`).join("; ")
    )
  }
}
