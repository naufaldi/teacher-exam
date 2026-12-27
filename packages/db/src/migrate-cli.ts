import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { applySqliteMigrations } from "./apply-sqlite-migrations"
import { requireExistingFromEnv } from "./sqlite-path"

function loadRootEnvFile(): void {
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env")
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim()
    if (trimmed === "" || trimmed.startsWith("#")) continue
    const eq = trimmed.indexOf("=")
    if (eq === -1) continue
    const key = trimmed.slice(0, eq)
    if (process.env[key] !== undefined) continue
    process.env[key] = trimmed.slice(eq + 1)
  }
}

if (!process.env["DATABASE_URL"]) loadRootEnvFile()

const databaseUrl = process.env["DATABASE_URL"] ?? "file:../../data/teacher-exam.sqlite"
const result = await applySqliteMigrations(databaseUrl, { requireExisting: requireExistingFromEnv() })
if (result.backupPath !== undefined) console.log(`sqlite backup before migrate -> ${result.backupPath}`)
console.log(`sqlite migrate ok (${result.tables.length} tables)`)
