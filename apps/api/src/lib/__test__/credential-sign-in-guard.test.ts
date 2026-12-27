import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { createRateLimitChecker, type RateWindow } from "../../api/lib/rate-limit-core"
import { withCredentialSignInGuard } from "../credential-sign-in-guard"

const URL_SIGN_IN = "http://localhost:3000/api/auth/sign-in/email"

function signInRequest(email: string) {
  return new Request(URL_SIGN_IN, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "whatever-password-123" })
  })
}

function memoryTake() {
  const checkers = new Map<string, ReturnType<typeof createRateLimitChecker>>()
  return async (key: string, windows: ReadonlyArray<RateWindow>) => {
    const id = JSON.stringify(windows)
    const checker = checkers.get(id) ?? createRateLimitChecker(windows)
    checkers.set(id, checker)
    return checker.check(key)
  }
}

function setup(clientKey: (request: Request) => string = () => "ip:203.0.113.7") {
  const seen: Array<string> = []
  const handler = withCredentialSignInGuard(
    async (request) => {
      seen.push(await request.text())
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
    clientKey,
    memoryTake()
  )
  return { handler, seen }
}

describe("credential sign-in guard", () => {
  it("lets five attempts per minute from one client through, then answers 429 with a retry time", async () => {
    const { handler, seen } = setup()

    const statuses: Array<number> = []
    for (let i = 0; i < 6; i++) statuses.push((await handler(signInRequest(`admin${i}@synthetic.test`))).status)
    const limited = await handler(signInRequest("admin@synthetic.test"))

    expect(statuses).toEqual([200, 200, 200, 200, 200, 429])
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
    expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED" })
    expect(seen).toHaveLength(5)
    expect(seen[0]).toContain("admin0@synthetic.test")
  })

  it("caps attempts on one email across many clients", async () => {
    let n = 0
    const { handler } = setup(() => `ip:198.51.100.${n++}`)

    const statuses: Array<number> = []
    for (let i = 0; i < 11; i++) statuses.push((await handler(signInRequest("Admin@Synthetic.test "))).status)

    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true)
    expect(statuses[10]).toBe(429)
  })

  it("leaves Google sign-in, sessions and sign-out alone", async () => {
    const { handler } = setup()

    for (let i = 0; i < 10; i++) {
      expect((await handler(new Request("http://localhost:3000/api/auth/get-session"))).status).toBe(200)
      expect((await handler(new Request("http://localhost:3000/api/auth/sign-in/social", { method: "POST" }))).status)
        .toBe(200)
    }
  })

  it("refuses to sign in when the limit store fails", async () => {
    const handler = withCredentialSignInGuard(
      async () => new Response("{}", { status: 200 }),
      () => "ip:203.0.113.7",
      async () => {
        throw new Error("store down")
      }
    )

    expect((await handler(signInRequest("admin@synthetic.test"))).status).toBe(503)
  })
})

describe("credential sign-in guard wiring", () => {
  it.each([
    ["src/index.ts", "nodeSignInClientKey"],
    ["src/worker-runtime.ts", "workerSignInClientKey"]
  ])("%s routes better-auth through the guard", (file, clientKey) => {
    const source = readFileSync(join(process.cwd(), file), "utf8")
    expect(source).toContain(`withCredentialSignInGuard(getAuth().handler, ${clientKey})`)
  })
})
