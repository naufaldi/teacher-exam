import { SqliteClient } from "@effect/sql-sqlite-node"
import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import { verifyPassword } from "better-auth/crypto"
import Database from "better-sqlite3"
import { Effect, Either } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { runSuperAdminBootstrap, type SuperAdminBootstrapInput } from "../super-admin-bootstrap"

const PASSWORD = "synthetic-pass-phrase-0001"
const OTHER_PASSWORD = "synthetic-pass-phrase-0002"

async function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), "super-admin-bootstrap-")), "boot.sqlite")
  await applySqliteMigrations(file)
  const db = new Database(file)
  db.exec(`
    INSERT INTO user (id, name, email, username, email_verified) VALUES ('guru', 'Guru', 'guru@synthetic.test', 'guru', 1);
    INSERT INTO account (id, account_id, provider_id, user_id) VALUES ('g1', 'google-1', 'google', 'guru');
    INSERT INTO session (id, expires_at, token, user_id) VALUES ('s-guru', 4102444800000, 'tok-guru', 'guru');
  `)
  db.close()
  return file
}

function run(file: string, input: SuperAdminBootstrapInput) {
  return Effect.runPromise(
    Effect.either(runSuperAdminBootstrap(input)).pipe(Effect.provide(SqliteClient.layer({ filename: file })))
  )
}

function query<T>(file: string, sql: string, ...params: Array<unknown>): Array<T> {
  const db = new Database(file, { readonly: true })
  try {
    return db.prepare(sql).all(...params) as Array<T>
  } finally {
    db.close()
  }
}

const holders = (file: string) =>
  query<{ email: string }>(file, "SELECT email FROM user WHERE role = 'super_admin'").map((row) => row.email)
const adminHash = (file: string) =>
  query<{ password: string }>(
    file,
    "SELECT a.password FROM account a JOIN user u ON u.id = a.user_id WHERE u.role = 'super_admin' AND a.provider_id = 'credential'"
  )[0]?.password ?? ""
const audits = (file: string) =>
  query<{ action: string }>(file, "SELECT action FROM admin_audit_log ORDER BY rowid").map((row) => row.action)

describe("super admin bootstrap", () => {
  it("creates the password-only admin once; a rerun keeps the original password", async () => {
    const file = await fixture()

    const first = await run(file, { email: "Admin@Synthetic.test", password: PASSWORD, mode: "create" })
    const again = await run(file, { email: "admin@synthetic.test", password: OTHER_PASSWORD, mode: "create" })

    expect(first).toEqual(Either.right(expect.objectContaining({ outcome: "created" })))
    expect(again).toEqual(Either.right(expect.objectContaining({ outcome: "already_exists" })))
    expect(holders(file)).toEqual(["admin@synthetic.test"])
    expect(await verifyPassword({ hash: adminHash(file), password: PASSWORD })).toBe(true)
    expect(audits(file)).toEqual(["super_admin.bootstrap"])
  })

  it.each([
    ["a teacher's email", "guru@synthetic.test", "email_in_use"]
  ])("refuses %s without touching that account", async (_label, email, reason) => {
    const file = await fixture()

    const result = await run(file, { email, password: PASSWORD, mode: "create" })

    expect(Either.isLeft(result) && result.left).toMatchObject({ _tag: "SuperAdminBootstrapRefused", reason })
    expect(holders(file)).toEqual([])
    expect(query(file, "SELECT provider_id AS p FROM account WHERE user_id = 'guru'")).toEqual([{ p: "google" }])
  })

  it("refuses a second admin", async () => {
    const file = await fixture()
    await run(file, { email: "admin@synthetic.test", password: PASSWORD, mode: "create" })

    const result = await run(file, { email: "other@synthetic.test", password: PASSWORD, mode: "create" })

    expect(Either.isLeft(result) && result.left).toMatchObject({ reason: "another_super_admin" })
    expect(holders(file)).toEqual(["admin@synthetic.test"])
  })

  it("refuses while a holder from the old Google bootstrap still exists", async () => {
    const file = await fixture()
    const db = new Database(file)
    db.exec("UPDATE user SET role = 'super_admin' WHERE id = 'guru'")
    db.close()

    const result = await run(file, { email: "admin@synthetic.test", password: PASSWORD, mode: "create" })

    expect(Either.isLeft(result) && result.left).toMatchObject({ reason: "legacy_google_holder" })
    expect(query(file, "SELECT id FROM user WHERE email = 'admin@synthetic.test'")).toEqual([])
  })

  it.each(["short-password", "x".repeat(129)])(
    "refuses a password outside 16-128 characters and writes nothing",
    async (password) => {
      const file = await fixture()

      const result = await run(file, { email: "admin@synthetic.test", password, mode: "create" })

      expect(Either.isLeft(result) && result.left).toMatchObject({ reason: "weak_password" })
      expect(holders(file)).toEqual([])
    }
  )

  it("resets the password only when asked and signs the admin out everywhere", async () => {
    const file = await fixture()
    await run(file, { email: "admin@synthetic.test", password: PASSWORD, mode: "create" })
    const db = new Database(file)
    db.exec(
      "INSERT INTO session (id, expires_at, token, user_id) SELECT 's-admin', 4102444800000, 'tok-admin', id FROM user WHERE role = 'super_admin'"
    )
    db.close()

    const result = await run(file, { email: "admin@synthetic.test", password: OTHER_PASSWORD, mode: "reset" })

    expect(result).toEqual(Either.right(expect.objectContaining({ outcome: "password_reset" })))
    expect(await verifyPassword({ hash: adminHash(file), password: OTHER_PASSWORD })).toBe(true)
    expect(query(file, "SELECT id FROM session")).toEqual([{ id: "s-guru" }])
    expect(audits(file)).toEqual(["super_admin.bootstrap", "super_admin.password_reset"])
  })

  it("repairs a half-finished bootstrap that created the admin without a password", async () => {
    const file = await fixture()
    await run(file, { email: "admin@synthetic.test", password: PASSWORD, mode: "create" })
    const db = new Database(file)
    db.exec("DELETE FROM account WHERE provider_id = 'credential'")
    db.close()

    const result = await run(file, { email: "admin@synthetic.test", password: OTHER_PASSWORD, mode: "reset" })

    expect(result).toEqual(Either.right(expect.objectContaining({ outcome: "password_reset" })))
    expect(await verifyPassword({ hash: adminHash(file), password: OTHER_PASSWORD })).toBe(true)
  })

  it("refuses a reset for anyone who is not the password-only admin", async () => {
    const file = await fixture()

    const result = await run(file, { email: "guru@synthetic.test", password: OTHER_PASSWORD, mode: "reset" })

    expect(Either.isLeft(result) && result.left).toMatchObject({ reason: "not_super_admin" })
    expect(query(file, "SELECT provider_id AS p FROM account WHERE user_id = 'guru'")).toEqual([{ p: "google" }])
  })

  it("grants exactly one admin when two bootstraps race", async () => {
    const file = await fixture()

    const raced = await Effect.runPromise(
      Effect.all(
        [
          Effect.either(runSuperAdminBootstrap({ email: "one@synthetic.test", password: PASSWORD, mode: "create" })),
          Effect.either(runSuperAdminBootstrap({ email: "two@synthetic.test", password: PASSWORD, mode: "create" }))
        ],
        { concurrency: "unbounded" }
      ).pipe(Effect.provide(SqliteClient.layer({ filename: file })))
    )

    expect(raced.filter(Either.isRight)).toHaveLength(1)
    expect(holders(file)).toHaveLength(1)
    expect(query(file, "SELECT count(*) AS n FROM account WHERE provider_id = 'credential'")).toEqual([{ n: 1 }])
  })
})
