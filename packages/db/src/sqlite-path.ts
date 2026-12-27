import { existsSync, mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"

export interface ResolveSqliteOptions {
  readonly requireExisting?: boolean
}

const networkUrl = /^[a-z][a-z0-9+.-]*:\/\//i

export function resolveSqliteFilename(
  databaseUrl: string,
  cwd = process.cwd(),
  options: ResolveSqliteOptions = {}
): string {
  const trimmed = databaseUrl.trim()
  if (trimmed === ":memory:") return trimmed
  if (networkUrl.test(trimmed)) {
    const scheme = trimmed.slice(0, trimmed.indexOf(":"))
    throw new Error(`DATABASE_URL must be a SQLite file path or file: URL, not a ${scheme}:// URL`)
  }
  const withoutScheme = trimmed.startsWith("file:") ? trimmed.slice("file:".length) : trimmed
  if (withoutScheme.length === 0) {
    throw new Error("DATABASE_URL must be a SQLite file path or file: URL")
  }
  const filename = resolve(cwd, withoutScheme)
  if (options.requireExisting === true) {
    if (!existsSync(filename)) {
      throw new Error(
        `SQLite database ${filename} does not exist and SQLITE_REQUIRE_EXISTING is set; import or restore it before starting`
      )
    }
    return filename
  }
  mkdirSync(dirname(filename), { recursive: true })
  return filename
}

export function requireExistingFromEnv(env: Record<string, string | undefined> = process.env): boolean {
  return env["SQLITE_REQUIRE_EXISTING"] === "true"
}
