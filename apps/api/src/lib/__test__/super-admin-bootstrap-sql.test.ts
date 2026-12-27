import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import Database from "better-sqlite3"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { superAdminBootstrapSql } from "../super-admin-bootstrap-sql"

async function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), "super-admin-d1-")), "d1.sqlite")
  await applySqliteMigrations(file)
  const sqlite = new Database(file)
  sqlite.exec(`
    INSERT INTO user (id, name, email, username, email_verified) VALUES
      ('owner', 'Owner', 'owner@synthetic.test', 'owner', 1),
      ('guru', 'Guru', 'guru@synthetic.test', 'guru', 1),
      ('unverified', 'Belum', 'unverified@synthetic.test', 'unverified', 0),
      ('password-only', 'Sandi', 'password@synthetic.test', 'password-only', 1);
    INSERT INTO account (id, account_id, provider_id, user_id, password) VALUES
      ('a1', 'g1', 'google', 'owner', NULL),
      ('a2', 'g2', 'google', 'guru', NULL),
      ('a3', 'g3', 'google', 'unverified', NULL),
      ('a4', 'password@synthetic.test', 'credential', 'password-only', 'hash-must-stay');
  `)
  return sqlite
}

const holders = (db: Database.Database) => db.prepare("SELECT id FROM user WHERE role = 'super_admin'").all()
const audits = (db: Database.Database) =>
  db.prepare("SELECT action, actor_user_id AS actor, target_id AS target FROM admin_audit_log").all()

describe("D1 super admin bootstrap SQL", () => {
  it("binds a verified Google user once; a rerun adds nothing", async () => {
    const db = await fixture()
    db.exec(superAdminBootstrapSql("Owner@synthetic.test"))
    db.exec(superAdminBootstrapSql("owner@synthetic.test"))

    expect(holders(db)).toEqual([{ id: "owner" }])
    expect(audits(db)).toEqual([{ action: "super_admin.bootstrap", actor: "owner", target: "owner" }])
  })

  it.each(["nobody@synthetic.test", "unverified@synthetic.test", "password@synthetic.test"])(
    "grants nothing to %s",
    async (email) => {
      const db = await fixture()
      db.exec(superAdminBootstrapSql(email))
      expect(holders(db)).toEqual([])
      expect(audits(db)).toEqual([])
    }
  )

  it("logs a fresh grant after the role was handed back", async () => {
    const db = await fixture()
    db.exec(superAdminBootstrapSql("owner@synthetic.test"))
    db.exec("UPDATE user SET role = 'teacher' WHERE id = 'owner'")
    db.exec(superAdminBootstrapSql("owner@synthetic.test"))

    expect(holders(db)).toEqual([{ id: "owner" }])
    expect(audits(db)).toHaveLength(2)
  })

  it("does not grant a second super admin", async () => {
    const db = await fixture()
    db.exec(superAdminBootstrapSql("owner@synthetic.test"))
    db.exec(superAdminBootstrapSql("guru@synthetic.test"))
    expect(holders(db)).toEqual([{ id: "owner" }])
    expect(audits(db)).toHaveLength(1)
  })

  it.each(["x'; DROP TABLE user; --", "not-an-email", "a@b", ""])("rejects unsafe input %j", (email) => {
    expect(() => superAdminBootstrapSql(email)).toThrow(/email/i)
  })
})
