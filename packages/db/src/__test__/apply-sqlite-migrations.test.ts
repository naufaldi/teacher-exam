import Database from "better-sqlite3"
import { cpSync, existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"

const shippedMigrations = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations")

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "teacher-exam-sqlite-"))
}

function seedUser(dbPath: string): void {
  const db = new Database(dbPath)
  db.prepare("INSERT INTO user (id, name, email, username) VALUES ('u-1', 'Bu Sari', 'sari@example.test', 'sari')")
    .run()
  db.close()
}

function brokenMigrationsFolder(): string {
  const folder = join(scratch(), "migrations")
  cpSync(shippedMigrations, folder, { recursive: true })
  writeFileSync(
    join(folder, "0001_broken.sql"),
    "ALTER TABLE `exams` ADD `broken_column` text;--> statement-breakpoint\nINSERT INTO `missing_table` VALUES (1);"
  )
  const journalPath = join(folder, "meta", "_journal.json")
  const journal = {
    version: "7",
    dialect: "sqlite",
    entries: [
      { idx: 0, version: "6", when: 1797735019862, tag: "0000_sqlite_baseline", breakpoints: true },
      { idx: 1, version: "6", when: 1897735019862, tag: "0001_broken", breakpoints: true }
    ]
  }
  writeFileSync(journalPath, JSON.stringify(journal))
  return folder
}

describe("applySqliteMigrations", () => {
  test("creates auth and exam tables on an empty SQLite file", async () => {
    const dbPath = join(scratch(), "app.sqlite")
    const result = await applySqliteMigrations(dbPath)

    expect(result.tables).toEqual(expect.arrayContaining([
      "user",
      "session",
      "account",
      "verification",
      "exams",
      "questions",
      "rate_limit_counters"
    ]))
    expect(result.backupPath).toBeUndefined()
  })

  test("refuses to create a database when an existing one is required", async () => {
    const dbPath = join(scratch(), "data", "app.sqlite")
    await expect(applySqliteMigrations(dbPath, { requireExisting: true })).rejects.toThrow(/does not exist/)
    expect(existsSync(dbPath)).toBe(false)
  })

  test("takes no backup when the database is already current", async () => {
    const dir = scratch()
    const dbPath = join(dir, "app.sqlite")
    await applySqliteMigrations(dbPath)
    const again = await applySqliteMigrations(dbPath, { requireExisting: true })
    expect(again.backupPath).toBeUndefined()
    expect(readdirSync(dir)).toEqual(["app.sqlite"])
  })

  test("a failed migration keeps existing rows and leaves a pre-migration backup", async () => {
    const dbPath = join(scratch(), "app.sqlite")
    await applySqliteMigrations(dbPath)
    seedUser(dbPath)

    await expect(applySqliteMigrations(dbPath, { migrationsFolder: brokenMigrationsFolder() }))
      .rejects.toThrow(/missing_table/)

    const db = new Database(dbPath, { readonly: true })
    expect(db.prepare("SELECT email FROM user WHERE id = 'u-1'").get()).toEqual({ email: "sari@example.test" })
    const columns = db.prepare("PRAGMA table_info(exams)").all() as Array<{ name: string }>
    expect(columns.map((column) => column.name)).not.toContain("broken_column")
    db.close()

    const backups = readdirSync(dirname(dbPath)).filter((name) => name.includes(".pre-migrate-"))
    expect(backups).toHaveLength(1)
    const backup = new Database(join(dirname(dbPath), backups[0] ?? ""), { readonly: true })
    expect(backup.prepare("SELECT email FROM user WHERE id = 'u-1'").get()).toEqual({ email: "sari@example.test" })
    backup.close()
  })
})
