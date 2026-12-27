import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import { hashPassword, verifyPassword } from "better-auth/crypto"
import Database from "better-sqlite3"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import {
  createSuperAdminStatements,
  resetSuperAdminPasswordStatements,
  superAdminD1Script,
  superAdminStatusSql
} from "../super-admin-bootstrap-sql"

const PASSWORD = "synthetic-pass-phrase-0001"
const NEW_PASSWORD = "synthetic-pass-phrase-0002"
let hash = ""
let newHash = ""

beforeAll(async () => {
  hash = await hashPassword(PASSWORD)
  newHash = await hashPassword(NEW_PASSWORD)
})

async function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), "super-admin-sql-")), "d1.sqlite")
  await applySqliteMigrations(file)
  const db = new Database(file)
  db.exec(`
    INSERT INTO user (id, name, email, username, email_verified) VALUES
      ('guru', 'Guru', 'guru@synthetic.test', 'guru', 1);
    INSERT INTO account (id, account_id, provider_id, user_id) VALUES ('g1', 'google-1', 'google', 'guru');
    INSERT INTO session (id, expires_at, token, user_id) VALUES ('s-guru', 9999999999999, 'tok-guru', 'guru');
  `)
  return db
}

const ids = (n: number) => ({
  userId: `admin-${n}`,
  accountId: `acc-${n}`,
  auditId: `audit-${n}`,
  username: `super-admin-${n}`,
  nowMs: 1_800_000_000_000 + n
})

function create(db: Database.Database, email: string, n = 1, passwordHash = hash) {
  db.transaction(() => {
    for (const statement of createSuperAdminStatements({ email, passwordHash, ...ids(n) })) db.exec(statement)
  })()
}

function reset(db: Database.Database, email: string, passwordHash: string, n = 9) {
  db.transaction(() => {
    for (const statement of resetSuperAdminPasswordStatements({ email, passwordHash, ...ids(n) })) db.exec(statement)
  })()
}

const status = (db: Database.Database) => db.prepare(superAdminStatusSql()).all()
const credentialHash = (db: Database.Database, userId: string) =>
  (db.prepare("SELECT password FROM account WHERE user_id = ? AND provider_id = 'credential'").get(userId) as
    | { password: string }
    | undefined)?.password
const audits = (db: Database.Database) =>
  db.prepare("SELECT action, actor_user_id AS actor, target_id AS target FROM admin_audit_log ORDER BY rowid").all()

describe("super admin bootstrap statements", () => {
  it("creates one password-only super admin whose stored hash verifies the password", async () => {
    const db = await fixture()

    create(db, "Admin@Synthetic.test")

    expect(status(db)).toEqual([
      { id: "admin-1", email: "admin@synthetic.test", role: "super_admin", credentials: 1, otherProviders: 0 }
    ])
    expect(db.prepare("SELECT email_verified AS v, profile_completed AS p FROM user WHERE id = 'admin-1'").get())
      .toEqual({ v: 1, p: 1 })
    const stored = credentialHash(db, "admin-1")
    expect(stored).not.toContain(PASSWORD)
    expect(await verifyPassword({ hash: stored ?? "", password: PASSWORD })).toBe(true)
    expect(audits(db)).toEqual([{ action: "super_admin.bootstrap", actor: "admin-1", target: "admin-1" }])
  })

  it("leaves an existing admin and its password untouched on a rerun", async () => {
    const db = await fixture()
    create(db, "admin@synthetic.test", 1)

    create(db, "admin@synthetic.test", 2, newHash)

    expect(status(db)).toHaveLength(1)
    expect(credentialHash(db, "admin-1")).toBe(hash)
    expect(db.prepare("SELECT count(*) AS n FROM account").get()).toEqual({ n: 2 })
    expect(audits(db)).toHaveLength(1)
  })

  it("refuses an email that already belongs to a teacher and keeps that teacher's sign-in", async () => {
    const db = await fixture()

    create(db, "GURU@synthetic.test")

    expect(status(db)).toEqual([])
    expect(db.prepare("SELECT role FROM user WHERE id = 'guru'").get()).toEqual({ role: "teacher" })
    expect(db.prepare("SELECT provider_id AS p FROM account WHERE user_id = 'guru'").all()).toEqual([{ p: "google" }])
    expect(audits(db)).toEqual([])
  })

  it("never creates a second super admin", async () => {
    const db = await fixture()
    create(db, "admin@synthetic.test", 1)

    create(db, "other@synthetic.test", 2)

    expect(status(db)).toEqual([expect.objectContaining({ email: "admin@synthetic.test" })])
    expect(db.prepare("SELECT id FROM user WHERE email = 'other@synthetic.test'").all()).toEqual([])
  })

  it("resets the password only when asked, revoking that admin's sessions and leaving teachers alone", async () => {
    const db = await fixture()
    create(db, "admin@synthetic.test", 1)
    db.exec(
      "INSERT INTO session (id, expires_at, token, user_id) VALUES ('s-admin', 9999999999999, 'tok-admin', 'admin-1')"
    )

    reset(db, "admin@synthetic.test", newHash)

    expect(await verifyPassword({ hash: credentialHash(db, "admin-1") ?? "", password: NEW_PASSWORD })).toBe(true)
    expect(db.prepare("SELECT id FROM session ORDER BY id").all()).toEqual([{ id: "s-guru" }])
    expect(audits(db).at(-1)).toEqual({ action: "super_admin.password_reset", actor: "admin-1", target: "admin-1" })
  })

  it("does not reset or touch a teacher, or a holder still linked to Google", async () => {
    const db = await fixture()
    db.exec("UPDATE user SET role = 'super_admin' WHERE id = 'guru'")

    reset(db, "guru@synthetic.test", newHash)

    expect(db.prepare("SELECT provider_id AS p FROM account WHERE user_id = 'guru'").all()).toEqual([{ p: "google" }])
    expect(db.prepare("SELECT id FROM session").all()).toEqual([{ id: "s-guru" }])
    expect(audits(db)).toEqual([])
  })

  it("prints a D1 script that carries the hash, never the password, and ends with the holder status", () => {
    const script = superAdminD1Script(
      createSuperAdminStatements({ email: "admin@synthetic.test", passwordHash: hash, ...ids(1) })
    )

    expect(script).toContain(hash)
    expect(script).not.toContain(PASSWORD)
    expect(script.trim().endsWith(`${superAdminStatusSql()};`)).toBe(true)
  })

  it.each(["x'; DROP TABLE user; --", "not-an-email", "a@b", ""])("rejects unsafe email %j", (email) => {
    expect(() => createSuperAdminStatements({ email, passwordHash: hash, ...ids(1) })).toThrow(/email/i)
  })

  it.each([PASSWORD, "abc:def", "'; DROP TABLE user; --"])("rejects a value that is not a scrypt hash: %j", (value) => {
    expect(() => createSuperAdminStatements({ email: "admin@synthetic.test", passwordHash: value, ...ids(1) }))
      .toThrow(/hash/i)
  })
})
