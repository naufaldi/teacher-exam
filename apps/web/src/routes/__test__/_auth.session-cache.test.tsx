import { render, screen } from "@testing-library/react"
import type { ReactElement, ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api } from "../../lib/api"
import { clearSessionCache } from "../../lib/api/cache"
import { Route } from "../_auth"

const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }))

vi.mock("../../lib/auth-client", () => ({
  authClient: { getSession: mockGetSession },
  signOut: vi.fn()
}))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: Record<string, unknown>) => ({
    options: config,
    useRouteContext: () => ({ user: { id: "u1", name: "Budi", email: "b@example.com" } })
  }),
  redirect: (opts: Record<string, unknown>) => Object.assign(new Error("redirect"), opts),
  Outlet: () => null,
  Link: ({ children, preload, to }: { children: ReactNode; to: string; preload?: string }) => (
    <a href={to} data-router-link="" data-preload={preload}>{children}</a>
  )
}))

const options = (Route as unknown as {
  options: {
    beforeLoad: (args: { location: { pathname: string } }) => Promise<unknown>
    component: () => ReactElement
  }
}).options
const visit = (pathname: string) => options.beforeLoad({ location: { pathname } })
const signedIn = (profileCompleted = true) => ({
  data: { user: { id: "u1", name: "Budi", email: "b@example.com", profileCompleted } }
})

const mockFetch = vi.fn(async (_url: string) => new Response("[]"))
const paths = () => mockFetch.mock.calls.map(([url]) => url)

beforeEach(() => {
  clearSessionCache()
  mockGetSession.mockReset()
  mockGetSession.mockResolvedValue(signedIn())
  mockFetch.mockClear()
  vi.stubGlobal("fetch", mockFetch)
})

afterEach(() => vi.unstubAllGlobals())

describe("_auth loading", () => {
  it("reuses the session between navigations", async () => {
    await visit("/history")
    await visit("/kelas")
    expect(mockGetSession).toHaveBeenCalledTimes(1)
    expect(paths()).toEqual([])
  })

  it("starts the dashboard requests while the session check is pending", async () => {
    let release: (value: unknown) => void = () => {}
    mockGetSession.mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
    const pending = visit("/dashboard")
    expect(paths()).toEqual(expect.arrayContaining(["/api/exams", "/api/curriculum/catalog"]))
    release(signedIn())
    await pending
    await api.exams.list()
    expect(paths().filter((path) => path === "/api/exams")).toHaveLength(1)
  })

  it.each([[{ data: null }], [signedIn(false)]])("discards prefetched data when access is refused", async (result) => {
    mockGetSession.mockResolvedValueOnce(result)
    await expect(visit("/dashboard")).rejects.toBeInstanceOf(Error)
    await api.exams.list()
    expect(paths().filter((path) => path === "/api/exams")).toHaveLength(2)
  })

  it("navigates in-app from the brand link and preloads shell links on intent", () => {
    const Layout = options.component
    render(<Layout />)
    for (const name of ["Ujian Sekolah", "Dashboard", "Riwayat"]) {
      const link = screen.getByRole("link", { name })
      expect(link).toHaveAttribute("data-router-link")
      expect(link).toHaveAttribute("data-preload", "intent")
    }
  })
})
