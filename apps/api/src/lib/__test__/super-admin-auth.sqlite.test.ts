import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import { hashPassword, makeSignature } from "better-auth/crypto"
import Database from "better-sqlite3"
import { Effect, Layer, ManagedRuntime } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { createSuperAdminStatements } from "../super-admin-bootstrap-sql"

const ADMIN_EMAIL = "admin@synthetic.test"
const ADMIN_PASSWORD = "synthetic-admin-pass-phrase-01"
const TEACHER_PASSWORD = "synthetic-teacher-pass-phrase-1"
const AUTH = "http://localhost:3000/api/auth"
const ORIGIN = "http://localhost:5173"
const FAR_FUTURE = 4_102_444_800_000
let adminHash = ""
let teacherHash = ""

beforeAll(async () => {
  adminHash = await hashPassword(ADMIN_PASSWORD)
  teacherHash = await hashPassword(TEACHER_PASSWORD)
})

async function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), "super-admin-auth-")), "auth.sqlite")
  await applySqliteMigrations(file)
  const sqlite = new Database(file)
  try {
    sqlite.exec(`
      INSERT INTO user (id, name, email, username, email_verified, profile_completed) VALUES
        ('guru', 'Guru', 'guru@synthetic.test', 'guru', 1, 1),
        ('guru-pw', 'Guru Sandi', 'guru-pw@synthetic.test', 'guru-pw', 1, 1);
      INSERT INTO account (id, account_id, provider_id, user_id) VALUES ('g-guru', 'google-guru', 'google', 'guru');
      INSERT INTO account (id, account_id, provider_id, user_id, password)
        VALUES ('c-guru-pw', 'guru-pw', 'credential', 'guru-pw', '${teacherHash}');
      INSERT INTO session (id, expires_at, token, user_id) VALUES ('s-guru', ${FAR_FUTURE}, 'tok-guru', 'guru');
    `)
    for (
      const statement of createSuperAdminStatements({
        email: ADMIN_EMAIL,
        passwordHash: adminHash,
        userId: "admin",
        accountId: "c-admin",
        auditId: "audit-admin",
        username: "super-admin",
        nowMs: Date.now()
      })
    ) sqlite.exec(statement)
  } finally {
    sqlite.close()
  }
  return file
}

function query<T>(file: string, sql: string): Array<T> {
  const sqlite = new Database(file, { readonly: true })
  try {
    return sqlite.prepare(sql).all() as Array<T>
  } finally {
    sqlite.close()
  }
}

let disposers: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of disposers) await dispose()
  disposers = []
  vi.unstubAllEnvs()
})

async function boot(file: string, env: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  vi.resetModules()
  vi.doMock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))
  const [{ DbClient }, SqliteDrizzle, { SqliteClient }, schema, authModule, authService, admin, harness] = await Promise
    .all([
      import("../../api/services/db"),
      import("@effect/sql-drizzle/Sqlite"),
      import("@effect/sql-sqlite-node"),
      import("@teacher-exam/db/schema"),
      import("../auth"),
      import("../../api/services/auth-service"),
      import("../../api/services/admin-service"),
      import("../../api/__test__/test-harness")
    ])
  const dbLayer = Layer.effect(
    DbClient,
    Effect.map(
      SqliteDrizzle.makeWithConfig(
        { schema: schema as Record<string, unknown> } as Parameters<typeof SqliteDrizzle.makeWithConfig>[0]
      ),
      (db) => db as never
    )
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })))
  const runtime = ManagedRuntime.make(dbLayer)
  const db = await runtime.runPromise(DbClient)
  authService.setAuthEffectRunner((effect) => runtime.runPromise(effect))
  const auth = authModule.initAuth(db)
  const api = harness.buildTestHandler({
    authLayer: authService.AuthServiceLive,
    adminLayer: admin.AdminServiceLive.pipe(Layer.provide(dbLayer))
  })
  disposers.push(async () => {
    await api.dispose()
    await runtime.dispose()
  })
  return { api, auth }
}

type Booted = Awaited<ReturnType<typeof boot>>

function cookiesFrom(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ")
}

async function signIn(booted: Booted, email: string, password: string) {
  return booted.auth.handler(
    new Request(`${AUTH}/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ email, password })
    })
  )
}

async function signedSessionCookie(token: string) {
  const secret = process.env["SESSION_SECRET"] ?? ""
  return `better-auth.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}`
}

const overview = (booted: Booted, cookie?: string) =>
  booted.api.request("/api/admin/overview", cookie === undefined ? {} : { headers: { cookie } })

describe("super admin password sign-in against SQLite", () => {
  it("signs the admin in with email and password, opens the admin API, and sign-out ends access", async () => {
    const file = await fixture()
    const booted = await boot(file)

    const signedIn = await signIn(booted, "Admin@Synthetic.test", ADMIN_PASSWORD)
    expect(signedIn.status).toBe(200)
    const cookie = cookiesFrom(signedIn)
    expect((await overview(booted, cookie)).status).toBe(200)

    const signedOut = await booted.auth.handler(
      new Request(`${AUTH}/sign-out`, { method: "POST", headers: { cookie, origin: ORIGIN } })
    )
    expect(signedOut.status).toBe(200)

    expect((await overview(booted, cookie)).status).toBe(401)
    expect(query(file, "SELECT id FROM session WHERE user_id = 'admin'")).toEqual([])
  })

  it.each([
    ["the wrong password", ADMIN_EMAIL, "not-the-admin-password-000"],
    ["an unknown email", "nobody@synthetic.test", ADMIN_PASSWORD],
    ["a Google-only teacher", "guru@synthetic.test", ADMIN_PASSWORD]
  ])("answers %s with the same generic 401 and creates no session", async (_label, email, password) => {
    const file = await fixture()
    const booted = await boot(file)
    const before = query(file, "SELECT id FROM session ORDER BY id")

    const response = await signIn(booted, email, password)

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" })
    expect(query(file, "SELECT id FROM session ORDER BY id")).toEqual(before)
  })

  it("keeps password sign-in closed to teachers outside local dev auth", async () => {
    const file = await fixture()
    const booted = await boot(file, { DEV_AUTH_ENABLED: "false" })

    const response = await signIn(booted, "guru-pw@synthetic.test", TEACHER_PASSWORD)

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" })
    expect(query(file, "SELECT id FROM session WHERE user_id = 'guru-pw'")).toEqual([])
  })

  it("still lets the local dev teacher sign in with a password when dev auth is on", async () => {
    const file = await fixture()
    const booted = await boot(file, { DEV_AUTH_ENABLED: "true", NODE_ENV: "test" })

    const response = await signIn(booted, "guru-pw@synthetic.test", TEACHER_PASSWORD)

    expect(response.status).toBe(200)
  })

  it("refuses sign-up with a password", async () => {
    const file = await fixture()
    const booted = await boot(file)

    const response = await booted.auth.handler(
      new Request(`${AUTH}/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ email: "new@synthetic.test", password: ADMIN_PASSWORD, name: "Baru" })
      })
    )

    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(query(file, "SELECT id FROM user WHERE email = 'new@synthetic.test'")).toEqual([])
  })

  it("keeps a signed-in teacher out of the admin API", async () => {
    const file = await fixture()
    const booted = await boot(file)

    const response = await overview(booted, await signedSessionCookie("tok-guru"))

    expect(response.status).toBe(403)
  })

  it("never links Google to the admin account and never opens an admin session outside password sign-in", async () => {
    const file = await fixture()
    const booted = await boot(file)
    const ctx = await booted.auth.$context

    const linked = await ctx.internalAdapter.linkAccount({
      userId: "admin",
      providerId: "google",
      accountId: "google-x"
    })
      .catch(() => null)
    const session = await ctx.internalAdapter.createSession("admin").catch(() => null)

    expect(linked).toBeNull()
    expect(session).toBeNull()
    expect(query(file, "SELECT provider_id AS p FROM account WHERE user_id = 'admin'")).toEqual([{ p: "credential" }])
    expect(query(file, "SELECT id FROM session WHERE user_id = 'admin'")).toEqual([])
  })

  it("denies a holder granted through the old Google bootstrap, even with a live session", async () => {
    const file = await fixture()
    const sqlite = new Database(file)
    sqlite.exec("DELETE FROM user WHERE id = 'admin'; UPDATE user SET role = 'super_admin' WHERE id = 'guru'")
    sqlite.close()
    const booted = await boot(file)

    const response = await overview(booted, await signedSessionCookie("tok-guru"))

    expect(response.status).toBe(403)
  })
})
