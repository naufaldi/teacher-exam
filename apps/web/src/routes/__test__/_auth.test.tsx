import { fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { apiError, button, deferred, type FakeApi, mockApi, renderRoute } from "../../__test__/render-route.js"
import { api, apiFetchEither } from "../../lib/api.js"
import { Route } from "../_auth.js"
import { expectLocation } from "./pages-fixtures.js"

const SESSION = "GET /api/auth/get-session"
const SIGN_OUT = "POST /api/auth/sign-out"
const LIST = "GET /api/exams"
const CATALOG = "GET /api/curriculum/catalog"

const signedIn = (user: Record<string, unknown> = {}) => ({
  user: { id: "u1", name: "Budi Santoso", email: "budi@example.com", image: null, profileCompleted: true, ...user },
  session: { id: "s1" }
})
const routes = (session: unknown, extra: FakeApi = {}) => ({
  [SESSION]: session,
  [SIGN_OUT]: { success: true },
  [LIST]: [],
  [CATALOG]: [],
  ...extra
})
const open = (url: string, session: unknown, extra: FakeApi = {}) => renderRoute(Route, url, routes(session, extra))
const visit = (pathname: string) =>
  (Route.options.beforeLoad as unknown as (ctx: unknown) => Promise<unknown>)({ location: { pathname } })
const link = (name: string) => screen.getByRole("link", { name })

function stubReplace() {
  const replace = vi.fn()
  vi.stubGlobal("location", { ...window.location, replace })
  return replace
}

describe("signed-in layout", () => {
  it.each([
    ["/admin", null, "/masuk-admin"],
    ["/dashboard", null, "/?reason=session_expired"],
    ["/dashboard", signedIn({ profileCompleted: false }), "/onboarding"]
  ])("redirects %s when access is refused (%#)", async (url, session, href) => {
    const { router, sent } = await open(url, session)
    await expectLocation(router, href)
    if (url === "/dashboard") {
      await api.exams.list()
      expect(sent(LIST)).toHaveLength(2)
    }
  })

  it("lets an incomplete profile open onboarding", async () => {
    await open("/onboarding", signedIn({ profileCompleted: false }))
    expect(screen.getByText("Budi Santoso")).toBeInTheDocument()
  })

  it("starts dashboard requests during the session check and reuses the session", async () => {
    const pending = deferred()
    const { calls, sent } = mockApi(routes(pending.handler))
    const loading = visit("/dashboard")
    expect(calls.map((call) => call.route)).toEqual(expect.arrayContaining([LIST, CATALOG]))
    pending.resolve(signedIn())
    await expect(loading).resolves.toMatchObject({ user: { id: "u1" } })
    await api.exams.list()
    await visit("/kelas")
    expect(sent(LIST)).toHaveLength(1)
    expect(sent(SESSION)).toHaveLength(1)
  })

  it("shows teacher navigation and preloads links on intent", async () => {
    const { calls, router } = await open("/history", signedIn())
    const preload = vi.spyOn(router, "preloadRoute")
    expect(screen.getByText("BS")).toBeInTheDocument()
    expect(screen.queryByText("Admin")).toBeNull()
    expect(calls).toHaveLength(1)
    const links = {
      "Ujian Sekolah": "/dashboard",
      Dashboard: "/dashboard",
      Riwayat: "/history",
      "Bank Soal": "/bank-soal",
      Template: "/templates",
      Generate: "/generate",
      Kelas: "/kelas",
      Analitik: "/analytics",
      "Kebijakan privasi": "/privacy"
    }
    for (const [name, href] of Object.entries(links)) expect(link(name)).toHaveAttribute("href", href)
    expect(link("Bantuan")).toMatchObject({ target: "_blank", rel: "noopener noreferrer" })
    expect(link("Bantuan")).toHaveAttribute("href", "/help/notasi-matematika")

    for (const name of ["Ujian Sekolah", "Dashboard", "Riwayat"]) fireEvent.focus(link(name))
    await waitFor(() => expect(preload).toHaveBeenCalledTimes(3))
    fireEvent.click(link("Ujian Sekolah"))
    await expectLocation(router, "/dashboard")
  })

  it("shows the Admin link to the super admin", async () => {
    await open("/history", signedIn({ role: "super_admin", image: "https://example.com/a.png" }))
    expect(link("Admin")).toHaveAttribute("href", "/admin")
    expect(screen.getByAltText("Budi Santoso")).toBeInTheDocument()
  })

  it("signs out once and reloads the home page", async () => {
    const pending = deferred()
    const { sent } = await open("/history", signedIn(), { [SIGN_OUT]: pending.handler })
    const replace = stubReplace()
    const logout = button("Keluar")
    fireEvent.click(logout)
    fireEvent.click(logout)
    expect(logout).toBeDisabled()
    pending.resolve({ success: true })
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"))
    expect(sent(SIGN_OUT)).toHaveLength(1)
  })

  it("signs out on a 401 only while mounted", async () => {
    const { sent, unmount } = await open("/history", signedIn(), { [LIST]: apiError(401) })
    const replace = stubReplace()
    await apiFetchEither("/exams")
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/?reason=session_expired"))
    unmount()
    await apiFetchEither("/exams")
    expect(sent(SIGN_OUT)).toHaveLength(1)
  })
})
