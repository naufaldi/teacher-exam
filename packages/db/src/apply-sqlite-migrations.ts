import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { readMigrationFiles } from "drizzle-orm/migrator"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { resolveSqliteFilename } from "./sqlite-path"

const shippedMigrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "migrations")

export interface ApplySqliteMigrationsOptions {
  readonly requireExisting?: boolean
  readonly migrationsFolder?: string
}

export interface ApplySqliteMigrationsResult {
  readonly tables: Array<string>
  readonly backupPath: string | undefined
}

function lastAppliedMillis(sqlite: Database.Database): number | undefined {
  const table = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'"
  ).get()
  if (table === undefined) return undefined
  const row = sqlite.prepare(
    "SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1"
  ).get() as { created_at: number | string } | undefined
  return row === undefined ? undefined : Number(row.created_at)
}

function hasUserTables(sqlite: Database.Database): boolean {
  const row = sqlite.prepare(
    "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
  ).get() as { n: number }
  return row.n > 0
}

function backupName(filename: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  return `${filename}.pre-migrate-${stamp}.bak`
}

export async function applySqliteMigrations(
  databaseUrl: string,
  options: ApplySqliteMigrationsOptions = {}
): Promise<ApplySqliteMigrationsResult> {
  const migrationsFolder = options.migrationsFolder ?? shippedMigrationsFolder
  const filename = resolveSqliteFilename(databaseUrl, process.cwd(), {
    requireExisting: options.requireExisting === true
  })
  const sqlite = new Database(filename)
  try {
    sqlite.pragma("foreign_keys = ON")
    const migrations = readMigrationFiles({ migrationsFolder })
    const lastApplied = lastAppliedMillis(sqlite)
    const pending = migrations.filter((migration) => lastApplied === undefined || lastApplied < migration.folderMillis)
    let backupPath: string | undefined
    if (pending.length > 0 && filename !== ":memory:" && hasUserTables(sqlite)) {
      backupPath = backupName(filename)
      await sqlite.backup(backupPath)
    }
    migrate(drizzle(sqlite), { migrationsFolder })
    const rows = sqlite.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).all() as Array<{ name: string }>
    return { tables: rows.map((row) => row.name), backupPath }
  } finally {
    sqlite.close()
  }
}
