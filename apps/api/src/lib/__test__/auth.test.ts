import { hashPassword } from "better-auth/crypto"
import { Effect } from "effect"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import { addAccount, sessionCookie, withRealAuth } from "../../__test__/real-auth"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { profileIsComplete } from "../../api/handlers/me"
import { createRateLimitChecker, type RateLimitChecker, type RateWindow } from "../../api/lib/rate-limit-core"
import { AuthServiceLive, TestAuthServiceLayer } from "../../api/services/auth-service"
import { resolveAllowedCorsOrigins, resolveApiPort, resolveAuthBaseURL, resolveTrustedOrigins } from "../auth-origins"
import { withCredentialSignInGuard } from "../credential-sign-in-guard"
import { assertDevAuthNotEnabledInProduction, getDevCredentials } from "../dev-auth"
import { assertSessionSecretLength } from "../session-secret"

const PASSWORD = "synthetic-dev-pass-phrase-01"
const anonymous = { as: null }
const devLogin = (host = "localhost:3000") => ({ as: null, headers: { host } })

function stubDevAuth(enabled = "true", nodeEnv = "development", password = PASSWORD) {
  vi.stubEnv("DEV_AUTH_ENABLED", enabled)
  vi.stubEnv("NODE_ENV", nodeEnv)
  vi.stubEnv("DEV_AUTH_EMAIL", "dev@synthetic.test")
  vi.stubEnv("DEV_AUTH_PASSWORD", password)
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("route protection", () => {
  it("serves public routes anonymously and turns anonymous callers away from protected ones", async () => {
    const generateRaw = vi.fn(() => Effect.succeed("[]"))
    const app = createTestApp({ aiService: fakeAi({ generateRaw }) })
    expect((await app.get("/health", anonymous)).status).toBe(200)
    expect((await app.get("/public/exams/missing-share", anonymous)).status).toBe(404)
    expect(await app.get("/me", anonymous)).toMatchObject({ status: 401, body: { error: "Unauthorized" } })
    const generate = { subject: "bahasa_indonesia", grade: 5, difficulty: "sedang" }
    expect((await app.post("/ai/generate", generate, anonymous)).status).toBe(401)
    expect(generateRaw).not.toHaveBeenCalled()
    expect(await app.get("/me")).toMatchObject({ status: 200, body: { id: "teacher" } })
  })

  it("keeps the school logo out of the session while /api/me reads and writes it", async () => {
    const logo = `data:image/png;base64,${"A".repeat(20_000)}`
    const app = await withRealAuth(createTestApp({ driver: "d1", authLayer: AuthServiceLive }))
    const cookie = await sessionCookie(app, "teacher")
    const as = { as: null, headers: { cookie } }
    expect((await app.patch("/me", { schoolLogo: logo }, as)).status).toBe(200)

    const session = await app.authCall("/get-session?disableCookieCache=true", undefined, cookie)
    const { user } = await session.json() as { user: Record<string, unknown> }
    expect(user["id"]).toBe("teacher")
    expect(user).not.toHaveProperty("schoolLogo")
    expect(session.headers.getSetCookie().join("").length).toBeLessThan(4096)
    expect((await app.get("/me", as)).body).toMatchObject({ schoolLogo: logo })

    const maxAge = (await app.auth.$context).authCookies.sessionData.attributes.maxAge
    expect(maxAge).toBeGreaterThan(0)
    expect(maxAge).toBeLessThanOrEqual(300)
  })

  it("completes onboarding without a school but not without a username", async () => {
    const profile = { gradesTaught: [5], subjectsTaught: ["bahasa_indonesia"] }
    expect(await createTestApp().patch("/me", profile)).toMatchObject({ body: { profileCompleted: true } })
    expect(profileIsComplete({ ...profile, username: undefined })).toBe(false)
  })
})

describe("POST /api/dev/login", () => {
  it.each([
    ["", "development", "localhost:3000"],
    ["true", "production", "localhost:3000"],
    ["true", "development", "ujian-sekolah.naufaldi.com"],
    ["true", "development", "api-ujian-sekolah.naufaldi.com"]
  ])("refuses flag %j in %s on %s without trying to sign in", async (enabled, nodeEnv, host) => {
    stubDevAuth(enabled, nodeEnv)
    const signInEmail = vi.fn(() => Effect.succeed(new Response("{}")))
    const app = createTestApp({ authLayer: TestAuthServiceLayer({ signInEmail }) })
    expect(await app.post("/dev/login", undefined, devLogin(host))).toMatchObject({
      status: 403,
      body: { error: "Forbidden", message: "Dev auth is not available" }
    })
    expect(signInEmail).not.toHaveBeenCalled()
  })

  it("signs the dev teacher in with the configured credentials and forwards the cookie", async () => {
    stubDevAuth()
    const app = await withRealAuth(createTestApp({ authLayer: AuthServiceLive }))
    app.seed.user({ id: "dev", email: "dev@synthetic.test" })
    addAccount(app, "dev", "credential", await hashPassword(PASSWORD))
    for (const host of ["localhost:3000", "127.0.0.1:3001"]) {
      const res = await app.post("/dev/login", undefined, devLogin(host))
      expect(res).toMatchObject({ status: 200, body: { user: { id: "dev" } } })
      expect(res.headers.get("set-cookie")).toContain("better-auth.session_token")
    }
    stubDevAuth("true", "development", "wrong-dev-pass-phrase-000")
    expect((await app.post("/dev/login", undefined, devLogin())).status).toBe(401)
  })

  it("rejects missing credentials and the flag in production", () => {
    stubDevAuth("true", "production")
    expect(() => assertDevAuthNotEnabledInProduction()).toThrow("DEV_AUTH_ENABLED")
    vi.stubEnv("DEV_AUTH_EMAIL", "")
    expect(() => getDevCredentials()).toThrow("DEV_AUTH_EMAIL")
  })
})

describe("auth configuration", () => {
  it("refuses a short session secret and an unpatched better-auth", () => {
    vi.stubEnv("SESSION_SECRET", "too-short")
    expect(() => assertSessionSecretLength()).toThrow(/SESSION_SECRET/)
    vi.stubEnv("SESSION_SECRET", "a".repeat(32))
    expect(() => assertSessionSecretLength()).not.toThrow()

    const entry = createRequire(import.meta.url).resolve("better-auth")
    const { version } = JSON.parse(readFileSync(join(dirname(entry), "..", "package.json"), "utf8"))
    const [major, minor, patch] = version.split(".").map(Number)
    expect([major, minor]).toEqual([1, 7])
    expect(patch).toBeGreaterThanOrEqual(16)
  })

  it("trusts only the configured origins plus local dev ports", () => {
    const local = "http://localhost:5173"
    const app = "https://app.example.com"
    const preview = "https://preview.example.com"
    expect(resolveTrustedOrigins({ APP_URL: local })).toEqual([local])
    expect(resolveTrustedOrigins({ APP_URL: app, WEB_PORT: "5174" })).toEqual([app])
    expect(resolveTrustedOrigins({ APP_URL: app, AUTH_TRUSTED_ORIGINS: `${local}, ${preview} ` }))
      .toEqual([app, local, preview])
    expect(resolveAllowedCorsOrigins({ APP_URL: local, WEB_PORT: "5174", AUTH_TRUSTED_ORIGINS: preview }))
      .toEqual([local, "http://localhost:5174", preview])
  })

  it.each([
    [{ APP_URL: "http://localhost:5173" }, "http://localhost:3000"],
    [{ APP_URL: "http://localhost:5173", API_PORT: "3001", WEB_PORT: "5173" }, "http://localhost:3001"],
    [{ APP_URL: "https://web.example.com" }, "https://web.example.com"],
    [{ APP_URL: "https://web.example.com", BETTER_AUTH_URL: "https://api.example.com" }, "https://api.example.com"]
  ])("resolves the auth base URL for %j", (env, expected) => {
    expect(resolveAuthBaseURL(env)).toBe(expected)
  })

  it("rejects an API port that collides with the web port", () => {
    expect(resolveApiPort({})).toBe(3000)
    expect(() => resolveApiPort({ API_PORT: "3000", WEB_PORT: "3000" })).toThrow("API_PORT must not equal WEB_PORT")
  })
})

describe("credential sign-in guard", () => {
  const url = "http://localhost:3000/api/auth"
  const attempt = (email: string) =>
    new Request(`${url}/sign-in/email`, { method: "POST", body: JSON.stringify({ email, password: PASSWORD }) })

  function guard(clientKey: (request: Request) => string = () => "ip:203.0.113.7") {
    const seen: Array<string> = []
    const checkers = new Map<ReadonlyArray<RateWindow>, RateLimitChecker>()
    const handler = withCredentialSignInGuard(
      async (request) => {
        seen.push(await request.text())
        return new Response("{}")
      },
      clientKey,
      async (key, windows) => {
        const checker = checkers.get(windows) ?? createRateLimitChecker(windows)
        checkers.set(windows, checker)
        return checker.check(key)
      }
    )
    const statuses = async (count: number, email: (i: number) => string) => {
      const out: Array<number> = []
      for (let i = 0; i < count; i++) out.push((await handler(attempt(email(i)))).status)
      return out
    }
    return { handler, seen, statuses }
  }

  it("limits one client to five password attempts a minute and leaves other auth routes alone", async () => {
    const { handler, seen, statuses } = guard()
    expect(await statuses(6, (i) => `admin${i}@synthetic.test`)).toEqual([200, 200, 200, 200, 200, 429])
    const limited = await handler(attempt("admin@synthetic.test"))
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
    expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED" })
    expect(seen).toHaveLength(5)
    expect(seen[0]).toContain("admin0@synthetic.test")
    expect((await handler(new Request(`${url}/get-session`))).status).toBe(200)
    expect((await handler(new Request(`${url}/sign-in/social`, { method: "POST" }))).status).toBe(200)
  })

  it("caps attempts on one email across many clients", async () => {
    let n = 0
    const { statuses } = guard(() => `ip:198.51.100.${n++}`)
    expect(await statuses(11, (i) => i % 2 ? "Admin@Synthetic.test " : "admin@synthetic.test"))
      .toEqual([...Array(10).fill(200), 429])
  })

  it("refuses sign-in when the limit store fails", async () => {
    const handler = withCredentialSignInGuard(
      async () => new Response("{}"),
      () => "ip:203.0.113.7",
      () => Promise.reject(new Error("store down"))
    )
    expect((await handler(attempt("admin@synthetic.test"))).status).toBe(503)
  })

  it.each([["src/index.ts", "nodeSignInClientKey"], ["src/worker-runtime.ts", "workerSignInClientKey"]])(
    "%s routes better-auth through the guard",
    (file, clientKey) => {
      expect(readFileSync(file, "utf8")).toContain(`withCredentialSignInGuard(getAuth().handler, ${clientKey})`)
    }
  )
})
