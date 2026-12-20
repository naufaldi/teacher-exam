import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { resolveSqliteFilename } from "./sqlite-path"

const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "migrations")

export async function applySqliteMigrations(databaseUrl: string): Promise<Array<string>> {
  const filename = resolveSqliteFilename(databaseUrl)
  const sqlite = new Database(filename)
  try {
    sqlite.pragma("foreign_keys = ON")
    const db = drizzle(sqlite)
    migrate(db, { migrationsFolder })
    const rows = sqlite.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).all() as Array<{ name: string }>
    return rows.map((row) => row.name)
  } finally {
    sqlite.close()
  }
}
