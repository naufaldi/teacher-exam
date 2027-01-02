import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearSessionCache } from "../api/cache"
import { apiFetchEither } from "../api/core"
import { meApi } from "../api/me"
import { authClientBaseUrl, signOut } from "../auth-client"
import { isDevLoginEnabled } from "../dev-login"
import { getRouteSession } from "../session-cache"

const getSession = vi.hoisted(() => vi.fn())
vi.mock("better-auth/react", () => ({
  createAuthClient: () => ({ getSession, signOut: async () => ({ data: { success: true } }) })
}))

const session = (profileCompleted = true, ttl = 3_600_000) => ({
  data: { user: { id: "u1", profileCompleted }, session: { expiresAt: new Date(Date.now() + ttl) } }
})

beforeEach(() => {
  vi.useFakeTimers()
  clearSessionCache()
  getSession.mockReset()
  getSession.mockImplementation(async () => session())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("getRouteSession", () => {
  it.each([[3_600_000, 31_000], [5_000, 5_001]])(
    "reuses a session with %i ms left for at most %i ms",
    async (ttl, wait) => {
      getSession.mockImplementation(async () => session(true, ttl))
      await Promise.all([getRouteSession(), getRouteSession()])
      await getRouteSession()
      expect(getSession.mock.calls).toEqual([[{ query: { disableCookieCache: true } }]])
      vi.advanceTimersByTime(wait)
      await getRouteSession()
      expect(getSession).toHaveBeenCalledTimes(2)
    }
  )

  it("never reuses a signed-out, not onboarded or cleared session", async () => {
    getSession.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce(session(false))
    await getRouteSession()
    await getRouteSession()
    const pending = getRouteSession()
    clearSessionCache()
    await pending
    await getRouteSession()
    expect(getSession).toHaveBeenCalledTimes(4)
  })

  it.each([
    [401, () => apiFetchEither("/exams")],
    [200, () => meApi.update({ school: "SD 1" })],
    [200, () => signOut()]
  ])("asks again after a 401, profile update or sign-out (%#)", async (status, invalidate) => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status }))
    await getRouteSession()
    await invalidate()
    await getRouteSession()
    expect(getSession).toHaveBeenCalledTimes(2)
  })
})

it.each([
  [undefined, undefined, "http://127.0.0.1/api/auth"],
  [undefined, "/api", "http://127.0.0.1/api/auth"],
  [undefined, "https://api.example.com/api", "https://api.example.com/api/auth"],
  ["http://localhost:5173", undefined, "http://localhost:5173/api/auth"],
  ["http://localhost:5173", "/api", "http://localhost:5173/api/auth"]
])("builds an absolute auth URL from %s and %s", (origin, apiUrl, expected) => {
  expect(authClientBaseUrl(origin, apiUrl)).toBe(expected)
})

it("enables dev login only when opted in", () => {
  vi.stubEnv("VITE_DEV_AUTH", "true")
  expect(isDevLoginEnabled()).toBe(import.meta.env.DEV)
  vi.stubEnv("VITE_DEV_AUTH", "")
  expect(isDevLoginEnabled()).toBe(false)
})
