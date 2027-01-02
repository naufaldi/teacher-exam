import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearSessionCache } from "../api/cache"
import { apiFetchEither } from "../api/core"
import { meApi } from "../api/me"
import { getRouteSession } from "../session-cache"

const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }))

vi.mock("../auth-client", () => ({ authClient: { getSession: mockGetSession } }))

const session = (profileCompleted = true, expiresAt = new Date(Date.now() + 3_600_000)) => ({
  data: { user: { id: "u1", profileCompleted }, session: { expiresAt } }
})

beforeEach(() => {
  vi.useFakeTimers()
  clearSessionCache()
  mockGetSession.mockReset()
  mockGetSession.mockImplementation(async () => session())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("getRouteSession", () => {
  it("reuses a fresh session briefly, then asks the server again", async () => {
    await Promise.all([getRouteSession(), getRouteSession()])
    await getRouteSession()
    expect(mockGetSession).toHaveBeenCalledTimes(1)
    expect(mockGetSession).toHaveBeenCalledWith({ query: { disableCookieCache: true } })

    vi.advanceTimersByTime(61_000)
    await getRouteSession()
    expect(mockGetSession).toHaveBeenCalledTimes(2)
  })

  it("does not reuse a session past its expiry", async () => {
    mockGetSession.mockImplementation(async () => session(true, new Date(Date.now() + 5_000)))
    await getRouteSession()
    vi.advanceTimersByTime(5_001)
    await getRouteSession()
    expect(mockGetSession).toHaveBeenCalledTimes(2)
  })

  it("never reuses a signed-out or not yet onboarded session", async () => {
    mockGetSession.mockResolvedValueOnce({ data: null })
    mockGetSession.mockResolvedValueOnce(session(false))
    await getRouteSession()
    await getRouteSession()
    await getRouteSession()
    expect(mockGetSession).toHaveBeenCalledTimes(3)
  })

  it("asks again after a 401 or a profile update", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })))
    await getRouteSession()
    await apiFetchEither("/exams")
    await getRouteSession()
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })))
    await meApi.update({ school: "SD 1" })
    await getRouteSession()
    expect(mockGetSession).toHaveBeenCalledTimes(3)
  })

  it("does not keep a session that was cleared while loading", async () => {
    const pending = getRouteSession()
    clearSessionCache()
    await pending
    await getRouteSession()
    expect(mockGetSession).toHaveBeenCalledTimes(2)
  })
})
