import { hashPassword } from "better-auth/crypto"
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { addAccount, AuthServiceLive, cookiesFrom, sessionCookie, withRealAuth } from "../../__test__/real-auth"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { createSuperAdminStatements } from "../super-admin-bootstrap-sql"

const ADMIN = "admin@synthetic.test"
const PASSWORD = "synthetic-admin-pass-phrase-01"
const TEACHER_PASSWORD = "synthetic-teacher-pass-phrase-1"
let adminHash = ""
let teacherHash = ""

beforeAll(async () => {
  adminHash = await hashPassword(PASSWORD)
  teacherHash = await hashPassword(TEACHER_PASSWORD)
})
afterEach(() => {
  vi.unstubAllEnvs()
})

async function boot() {
  vi.stubEnv("DEV_AUTH_ENABLED", "false")
  vi.stubEnv("NODE_ENV", "test")
  const app = await withRealAuth(createTestApp({ authLayer: AuthServiceLive }))
  app.seed.user({ id: "guru", email: "guru@synthetic.test", emailVerified: true })
  app.seed.user({ id: "guru-pw", email: "guru-pw@synthetic.test", emailVerified: true })
  addAccount(app, "guru", "google")
  addAccount(app, "guru-pw", "credential", teacherHash)
  const ids = { userId: "admin", accountId: "c-admin", auditId: "audit-admin", username: "super-admin" }
  for (const s of createSuperAdminStatements({ email: ADMIN, passwordHash: adminHash, nowMs: Date.now(), ...ids })) {
    app.store.exec(s)
  }
  const overview = async (cookie: string) =>
    (await app.get("/admin/overview", { as: null, headers: { cookie } })).status
  const sessions = () => app.rows("SELECT user_id FROM session ORDER BY user_id").map((row) => row.user_id)
  return { ...app, overview, sessions }
}

it("signs the admin in with email and password, and sign-out ends access at once", async () => {
  const app = await boot()
  const signedIn = await app.signIn("Admin@Synthetic.test", PASSWORD)
  expect(signedIn.status).toBe(200)
  const cookie = cookiesFrom(signedIn)
  expect(await app.overview(cookie)).toBe(200)
  expect((await app.authCall("/sign-out", {}, cookie)).status).toBe(200)
  expect(await app.overview(cookie)).toBe(401)
  expect(app.sessions()).toEqual([])
})

it("answers every refused password sign-in with the same 401 and refuses sign-up", async () => {
  const app = await boot()
  for (
    const [email, password] of [
      [ADMIN, "not-the-admin-password-000"],
      ["nobody@synthetic.test", PASSWORD],
      ["guru@synthetic.test", PASSWORD],
      ["guru-pw@synthetic.test", TEACHER_PASSWORD]
    ] as const
  ) {
    const response = await app.signIn(email, password)
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" })
  }
  expect(app.sessions()).toEqual([])

  const signUp = await app.authCall("/sign-up/email", { email: "new@synthetic.test", password: PASSWORD, name: "B" })
  expect(signUp.status).toBeGreaterThanOrEqual(400)
  expect(app.rows("SELECT id FROM user WHERE email = 'new@synthetic.test'")).toEqual([])

  vi.stubEnv("DEV_AUTH_ENABLED", "true")
  expect((await app.signIn("guru-pw@synthetic.test", TEACHER_PASSWORD)).status).toBe(200)
})

it("never links Google to the admin or opens an admin session outside password sign-in", async () => {
  const app = await boot()
  const { internalAdapter } = await app.auth.$context
  const link = { userId: "admin", providerId: "google", accountId: "google-x" }
  expect(await internalAdapter.linkAccount(link).catch(() => null)).toBeNull()
  expect(await internalAdapter.createSession("admin").catch(() => null)).toBeNull()
  expect(app.rows("SELECT provider_id AS p FROM account WHERE user_id = 'admin'")).toEqual([{ p: "credential" }])
  expect(app.sessions()).toEqual([])
})

it("keeps teachers and holders from the old Google bootstrap out of the admin API", async () => {
  const app = await boot()
  const cookie = await sessionCookie(app, "guru")
  expect(await app.overview(cookie)).toBe(403)
  app.store.exec("DELETE FROM user WHERE id = 'admin'; UPDATE user SET role = 'super_admin' WHERE id = 'guru'")
  expect(await app.overview(cookie)).toBe(403)
})
