import { mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"

export function resolveSqliteFilename(databaseUrl: string, cwd = process.cwd()): string {
  const trimmed = databaseUrl.trim()
  if (trimmed === ":memory:") return trimmed
  const withoutScheme = trimmed.startsWith("file:") ? trimmed.slice("file:".length) : trimmed
  if (withoutScheme.length === 0) {
    throw new Error("DATABASE_URL must be a SQLite file path or file: URL")
  }
  const filename = resolve(cwd, withoutScheme)
  mkdirSync(dirname(filename), { recursive: true })
  return filename
}
