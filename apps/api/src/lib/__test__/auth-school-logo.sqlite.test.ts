import { makeSignature } from "better-auth/crypto"
import { ManagedRuntime } from "effect"
import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { buildTestHandler } from "../../api/__test__/test-harness"
import { AuthServiceLive } from "../../api/services/auth-service"
import { DbClient } from "../../api/services/db"
import { initAuth } from "../auth"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

const LOGO = `data:image/png;base64,${"A".repeat(20_000)}`

it("keeps the school logo out of the session while /api/me reads and writes it", async () => {
  const fixture = makeSqliteD1Fixture()
  fixture.store.exec(
    "INSERT INTO session (id, expires_at, token, user_id) VALUES ('s1', 4102444800000, 'tok', 'teacher')"
  )
  const runtime = ManagedRuntime.make(fixture.layer)
  const auth = initAuth(await runtime.runPromise(DbClient))
  const app = buildTestHandler({ authLayer: AuthServiceLive, dbLayer: fixture.layer })
  try {
    const signature = await makeSignature("tok", process.env["SESSION_SECRET"] ?? "")
    const headers = {
      "cookie": `better-auth.session_token=${encodeURIComponent(`tok.${signature}`)}`,
      "content-type": "application/json"
    }
    const saved = await app.request("/api/me", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ schoolLogo: LOGO })
    })
    expect(saved.status).toBe(200)

    const session = await auth.handler(
      new Request("http://localhost:3000/api/auth/get-session?disableCookieCache=true", { headers })
    )
    const body = await session.json() as { user: Record<string, unknown> }
    expect(body.user["id"]).toBe("teacher")
    expect(body.user).not.toHaveProperty("schoolLogo")
    expect(session.headers.getSetCookie().join("").length).toBeLessThan(4096)

    const profile = await (await app.request("/api/me", { headers })).json()
    expect(profile).toMatchObject({ schoolLogo: LOGO })
  } finally {
    await app.dispose()
    await runtime.dispose()
    fixture.close()
  }
})
