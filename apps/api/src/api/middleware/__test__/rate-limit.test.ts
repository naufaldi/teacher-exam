import { Effect } from "effect"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { sessionCookie, withRealAuth } from "../../../__test__/real-auth"
import { createTestApp, type TestApp } from "../../../__test__/sqlite-test-app"
import {
  AI_GENERATE_RATE_WINDOWS,
  closeRateLimitStore,
  createRateLimitChecker,
  setRateLimitD1,
  takePersistedRateLimitHit
} from "../../lib/rate-limit-core"
import { mergeTrustedProxyAddresses, publicBankClientKey, stampSocketPeer } from "../ip-rate-limit"

const limited = (retryAfterSec: number) => ({
  _tag: "ApiRateLimited",
  code: "RATE_LIMITED",
  error: "Terlalu banyak permintaan. Silakan coba lagi sebentar.",
  retryAfterSec
})
const window = (windowMs: number, max = 1, now = () => 1_000_000) => ({ windows: [{ windowMs, max }], now })
const as = async (app: TestApp, userId: string) => ({
  as: userId,
  headers: { cookie: await sessionCookie(app, userId) }
})

describe("per-user limits", () => {
  it("limits each signed-in user until the window passes and answers 401 to anonymous callers", async () => {
    let now = 1_000_000
    const app = await withRealAuth(createTestApp({ rateLimit: window(60_000, 2, () => now) }))
    const me = await as(app, "teacher")
    for (let i = 0; i < 2; i++) expect((await app.get("/me", me)).status).toBe(200)
    const blocked = await app.get("/me", me)
    expect(blocked).toMatchObject({ status: 429, body: limited(60) })
    expect(blocked.headers.get("Retry-After")).toBe("60")
    expect((await app.get("/me", await as(app, "other"))).status).toBe(200)
    for (let i = 0; i < 3; i++) expect((await app.get("/me", { as: null })).status).toBe(401)
    now += 60_001
    expect((await app.get("/me", me)).status).toBe(200)
  })

  it("shares one AI window between regenerate and pembahasan, per teacher", async () => {
    const app = await withRealAuth(createTestApp({ aiRateLimit: window(86_400_000) }))
    const me = await as(app, "teacher")
    const other = await as(app, "other")
    expect((await app.post("/questions/q-1/regenerate", {}, me)).status).not.toBe(429)
    const blocked = await app.post("/questions/q-1/regenerate", {}, me)
    expect(blocked.status).toBe(429)
    expect(blocked.body).toEqual(limited(86_400))
    expect((await app.post("/exams/exam-1/discussion", undefined, me)).status).toBe(429)
    expect((await app.post("/exams/exam-1/discussion", undefined, other)).status).not.toBe(429)
    expect((await app.post("/questions/q-1/regenerate", {}, other)).status).toBe(429)
    expect((await app.post("/questions/q-1/regenerate", {})).status).not.toBe(429)
    expect((await app.post("/questions/q-1/regenerate", {})).status).toBe(429)
  })

  it("refuses the 31st AI request in a day", () => {
    let now = 0
    const checker = createRateLimitChecker(AI_GENERATE_RATE_WINDOWS, { now: () => now })
    for (let hit = 0; hit < 30; hit++, now += 60_000) expect(checker.check("ai:guru-1").allowed).toBe(true)
    expect(checker.check("ai:guru-1")).toEqual({ allowed: false, retryAfterSec: 84_600 })
  })
})

describe("public IP limits", () => {
  it.each([
    ["203.0.113.10", "198.51.100.8", "bank:198.51.100.8"],
    ["203.0.113.99", "198.51.100.8", "bank:198.51.100.8"],
    [`203.0.113.10${"x".repeat(400)}`, "127.0.0.1", "bank:127.0.0.1"],
    ["not an ip", "127.0.0.1", "bank:127.0.0.1"],
    ["203.0.113.10", "127.0.0.1", "bank:203.0.113.10"],
    ["2001:db8::1", "127.0.0.1", "bank:2001:db8::1"],
    ["203.0.113.10", undefined, "bank:anonymous"]
  ])("keys header %s from peer %s as %s", (header, remoteAddress, key) => {
    expect(publicBankClientKey(header, { remoteAddress })).toBe(key)
  })

  it("replaces a spoofed peer header and trusts only valid resolved proxies", () => {
    const headers = new Headers({ "x-teacher-exam-peer": "127.0.0.1" })
    stampSocketPeer(headers, "198.51.100.8")
    expect(headers.get("x-teacher-exam-peer")).toBe("198.51.100.8")
    stampSocketPeer(headers, undefined)
    expect(headers.has("x-teacher-exam-peer")).toBe(false)
    expect(mergeTrustedProxyAddresses(["127.0.0.1"], ["172.18.0.4", "not-an-ip"])).toEqual(["127.0.0.1", "172.18.0.4"])
  })

  it("does not give a rotated cf-connecting-ip its own window", async () => {
    const app = createTestApp({ publicBankRateLimit: window(60_000) })
    const get = (ip: string) => app.get("/bank/sheets/public", { as: null, headers: { "cf-connecting-ip": ip } })
    expect((await get("203.0.113.10")).status).not.toBe(429)
    expect(await get("203.0.113.10")).toMatchObject({ status: 429, body: limited(60) })
    expect((await get("203.0.113.11")).status).toBe(429)
  })
})

describe("persisted counters", () => {
  const WINDOWS = [{ windowMs: 60_000, max: 5 }, { windowMs: 3_600_000, max: 30 }]
  const T0 = 1_800_000_000_000
  const hit = (nowMs: number, key = "k", windows = WINDOWS) =>
    Effect.runPromise(takePersistedRateLimitHit(key, windows, nowMs))

  /** Yields before every statement so concurrent hits interleave like separate Worker isolates. */
  function d1Store() {
    const app = createTestApp({ driver: "d1" })
    setRateLimitD1({
      prepare: (query) => ({
        bind: (...params) => ({
          first: async <T>() => {
            await new Promise((resolve) => setImmediate(resolve))
            return (app.row(query, ...params) ?? null) as T | null
          }
        })
      })
    })
    onTestFinished(() => setRateLimitD1(undefined))
    return () => JSON.parse(app.row("SELECT hits FROM rate_limit_counters").hits) as Record<string, Array<number>>
  }

  const race = async (count: number) =>
    (await Promise.all(Array.from({ length: count }, (_, i) => hit(T0 + i)))).filter((r) => r.allowed).length

  it("keeps a separate counter per key in SQLite", async () => {
    vi.stubEnv("DATABASE_URL", createTestApp().store.name)
    onTestFinished(async () => {
      await closeRateLimitStore()
      vi.unstubAllEnvs()
    })
    const one = [{ windowMs: 60_000, max: 1 }]
    expect(await hit(T0, "a", one)).toEqual({ allowed: true })
    expect(await hit(T0, "b", one)).toEqual({ allowed: true })
    expect(await hit(T0, "a", one)).toEqual({ allowed: false, retryAfterSec: 60 })
  })

  it.each([20, 60])("records exactly the allowed hits when %i requests race on D1", async (count) => {
    const stored = d1Store()
    const allowed = await race(count)
    if (count === 20) expect(allowed).toBe(5)
    expect(allowed).toBeLessThanOrEqual(5)
    expect(stored()["60000"]).toHaveLength(allowed)
    expect(stored()["3600000"]).toHaveLength(allowed)
  })

  it("keeps a sliding window on D1", async () => {
    const stored = d1Store()
    const hits = [0, 1, 2, 3, 4].map((i) => T0 + i * 1_000)
    for (const at of hits) expect(await hit(at)).toEqual({ allowed: true })
    expect(await hit(T0 + 30_000)).toEqual({ allowed: false, retryAfterSec: 30 })
    expect(await hit(T0 + 60_001)).toEqual({ allowed: true })
    expect(stored()["60000"]).toEqual([...hits.slice(1), T0 + 60_001])
    expect(stored()["3600000"]).toHaveLength(6)
  })
})
