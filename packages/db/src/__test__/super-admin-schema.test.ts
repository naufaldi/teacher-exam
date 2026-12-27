import Database from "better-sqlite3"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"

async function migratedDb() {
  const file = join(mkdtempSync(join(tmpdir(), "super-admin-schema-")), "db.sqlite")
  await applySqliteMigrations(file)
  const db = new Database(file)
  db.pragma("foreign_keys = ON")
  db.prepare(
    "INSERT INTO user (id, name, email, username) VALUES ('u-1', 'Guru Satu', 'satu@example.test', 'satu'), ('u-2', 'Guru Dua', 'dua@example.test', 'dua')"
  ).run()
  return db
}

describe("super admin schema", () => {
  test("existing and new users are ordinary teachers by default", async () => {
    const db = await migratedDb()
    expect(db.prepare("SELECT id, role FROM user ORDER BY id").all()).toEqual([
      { id: "u-1", role: "teacher" },
      { id: "u-2", role: "teacher" }
    ])
  })

  test("the database refuses a second super admin", async () => {
    const db = await migratedDb()
    db.prepare("UPDATE user SET role = 'super_admin' WHERE id = 'u-1'").run()
    expect(() => db.prepare("UPDATE user SET role = 'super_admin' WHERE id = 'u-2'").run()).toThrow(/UNIQUE/)
    expect(db.prepare("SELECT id FROM user WHERE role = 'super_admin'").all()).toEqual([{ id: "u-1" }])
  })

  test("audit entries outlive the account they describe", async () => {
    const db = await migratedDb()
    db.prepare(
      "INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, target_label) VALUES ('a-1', 'u-1', 'user.delete', 'user', 'u-2', 'dua@example.test')"
    ).run()
    db.prepare("DELETE FROM user WHERE id = 'u-2'").run()
    db.prepare("DELETE FROM user WHERE id = 'u-1'").run()
    expect(db.prepare("SELECT id, actor_user_id AS actor, target_label AS label FROM admin_audit_log").all()).toEqual([
      { id: "a-1", actor: null, label: "dua@example.test" }
    ])
  })
})
