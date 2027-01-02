import { verifyPassword } from "better-auth/crypto"
import { Effect, Either } from "effect"
import { describe, expect, it } from "vitest"
import { addAccount, sessionCookie } from "../../__test__/real-auth"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { runSuperAdminBootstrap } from "../super-admin-bootstrap"
import {
  createSuperAdminStatements,
  resetSuperAdminPasswordStatements,
  superAdminD1Script,
  superAdminStatusSql
} from "../super-admin-bootstrap-sql"

const ADMIN = "admin@synthetic.test"
const GURU = "guru@synthetic.test"
const PASSWORD = "synthetic-pass-phrase-0001"
const OTHER_PASSWORD = "synthetic-pass-phrase-0002"

async function setup() {
  const app = createTestApp()
  app.seed.user({ id: "guru", email: GURU, emailVerified: true })
  addAccount(app, "guru", "google")
  await sessionCookie(app, "guru")
  const column = (sql: string) => app.store.prepare(sql).pluck().all()
  return {
    ...app,
    boot: async (email: string, password = PASSWORD, mode: "create" | "reset" = "create") => {
      const result = await app.run(Effect.either(runSuperAdminBootstrap({ email, password, mode })))
      return Either.isRight(result) ? result.right.outcome : result.left
    },
    holders: () => column("SELECT email FROM user WHERE role = 'super_admin'"),
    audits: () => column("SELECT action FROM admin_audit_log ORDER BY rowid"),
    sessions: () => column("SELECT id FROM session"),
    guruProviders: () => column("SELECT provider_id FROM account WHERE user_id = 'guru'"),
    adminHash: () => String(column("SELECT password FROM account WHERE provider_id = 'credential'")[0]),
    makeLegacyHolder: () => app.store.exec("UPDATE user SET role = 'super_admin' WHERE id = 'guru'")
  }
}

const refused = (reason: string) => expect.objectContaining({ _tag: "SuperAdminBootstrapRefused", reason })

describe("super admin bootstrap", () => {
  it("creates one admin, keeps its password on a rerun, and resets it only when asked", async () => {
    const app = await setup()
    expect(await app.boot("Admin@Synthetic.test")).toBe("created")
    expect(await app.boot(ADMIN, OTHER_PASSWORD)).toBe("already_exists")
    expect(await app.boot("other@synthetic.test")).toEqual(refused("another_super_admin"))
    expect(app.holders()).toEqual([ADMIN])
    expect(await verifyPassword({ hash: app.adminHash(), password: PASSWORD })).toBe(true)

    await sessionCookie(app, app.row("SELECT id FROM user WHERE role = 'super_admin'").id)
    expect(await app.boot(ADMIN, OTHER_PASSWORD, "reset")).toBe("password_reset")
    expect(await verifyPassword({ hash: app.adminHash(), password: OTHER_PASSWORD })).toBe(true)
    expect(app.sessions()).toEqual(["s-guru"])
    expect(app.audits()).toEqual(["super_admin.bootstrap", "super_admin.password_reset"])

    app.store.exec("DELETE FROM account WHERE provider_id = 'credential'")
    expect(await app.boot(ADMIN, PASSWORD, "reset")).toBe("password_reset")
    expect(await verifyPassword({ hash: app.adminHash(), password: PASSWORD })).toBe(true)
  })

  it("refuses weak passwords, teacher accounts and a legacy Google holder", async () => {
    const app = await setup()
    for (const weak of ["short-password", "x".repeat(129)]) {
      expect(await app.boot(ADMIN, weak)).toEqual(refused("weak_password"))
    }
    expect(await app.boot(GURU)).toEqual(refused("email_in_use"))
    expect(await app.boot(GURU, PASSWORD, "reset")).toEqual(refused("not_super_admin"))
    expect(app.holders()).toEqual([])
    expect(app.guruProviders()).toEqual(["google"])

    app.makeLegacyHolder()
    expect(await app.boot(ADMIN)).toEqual(refused("legacy_google_holder"))
    expect(app.holders()).toEqual([GURU])
  })

  it("grants exactly one admin when two bootstraps race", async () => {
    const app = await setup()
    const create = (email: string) =>
      Effect.either(runSuperAdminBootstrap({ email, password: PASSWORD, mode: "create" }))
    const raced = await app.run(
      Effect.all([create("one@synthetic.test"), create("two@synthetic.test")], { concurrency: "unbounded" })
    )
    expect(raced.filter((result) => Either.isRight(result))).toHaveLength(1)
    expect(app.holders()).toHaveLength(1)
    expect(app.rows("SELECT id FROM account WHERE provider_id = 'credential'")).toHaveLength(1)
  })
})

describe("guarded bootstrap statements", () => {
  const hash = `${"a".repeat(32)}:${"b".repeat(128)}`
  const newHash = `${"c".repeat(32)}:${"d".repeat(128)}`
  const input = (email: string, n = 1, passwordHash = hash) => ({
    email,
    passwordHash,
    userId: `admin-${n}`,
    accountId: `acc-${n}`,
    auditId: `audit-${n}`,
    username: `super-admin-${n}`,
    nowMs: 1_800_000_000_000 + n
  })

  async function sqlSetup() {
    const app = await setup()
    const exec = (statements: ReadonlyArray<string>) =>
      app.store.transaction(() => statements.forEach((statement) => app.store.exec(statement)))()
    return {
      ...app,
      create: (...args: Parameters<typeof input>) => exec(createSuperAdminStatements(input(...args))),
      reset: (email: string) => exec(resetSuperAdminPasswordStatements(input(email, 9, newHash)))
    }
  }

  it("creates one verified password-only admin and ignores reruns and second admins", async () => {
    const app = await sqlSetup()
    app.create("GURU@synthetic.test")
    expect(app.rows(superAdminStatusSql())).toEqual([])
    expect(app.guruProviders()).toEqual(["google"])
    expect(app.audits()).toEqual([])

    app.create("Admin@Synthetic.test")
    app.create(ADMIN, 2, newHash)
    app.create("other@synthetic.test", 3)
    expect(app.rows(superAdminStatusSql())).toEqual([
      { id: "admin-1", email: ADMIN, role: "super_admin", credentials: 1, otherProviders: 0 }
    ])
    expect(app.row("SELECT email_verified AS v, profile_completed AS p FROM user WHERE id = 'admin-1'"))
      .toEqual({ v: 1, p: 1 })
    expect(app.adminHash()).toBe(hash)
    expect(app.rows("SELECT id FROM account")).toHaveLength(2)
    expect(app.rows("SELECT id FROM user WHERE email = 'other@synthetic.test'")).toEqual([])

    await sessionCookie(app, "admin-1")
    app.reset(ADMIN)
    expect(app.adminHash()).toBe(newHash)
    expect(app.sessions()).toEqual(["s-guru"])
    const entry = { actor: "admin-1", target: "admin-1" }
    expect(app.rows("SELECT action, actor_user_id AS actor, target_id AS target FROM admin_audit_log ORDER BY rowid"))
      .toEqual([{ action: "super_admin.bootstrap", ...entry }, { action: "super_admin.password_reset", ...entry }])
  })

  it("does not reset a teacher or a holder still linked to Google", async () => {
    const app = await sqlSetup()
    app.reset(GURU)
    app.makeLegacyHolder()
    app.reset(GURU)
    expect(app.guruProviders()).toEqual(["google"])
    expect(app.sessions()).toEqual(["s-guru"])
    expect(app.audits()).toEqual([])
  })

  it("prints a D1 script with the hash that ends with the holder status", () => {
    const script = superAdminD1Script(createSuperAdminStatements(input(ADMIN)))
    expect(script).toContain(hash)
    expect(script.trim().endsWith(`${superAdminStatusSql()};`)).toBe(true)
  })

  it.each(["x'; DROP TABLE user; --", "not-an-email", "a@b", ""])("rejects unsafe email %j", (email) => {
    expect(() => createSuperAdminStatements(input(email))).toThrow(/email/i)
  })

  it.each([PASSWORD, "abc:def", "'; DROP TABLE user; --"])("rejects a value that is not a scrypt hash: %j", (v) => {
    expect(() => createSuperAdminStatements(input(ADMIN, 1, v))).toThrow(/hash/i)
  })
})
