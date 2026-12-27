import { ToastProvider } from "@teacher-exam/ui"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Either } from "effect"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Route } from "../_auth.admin"

const { admin, routeUser } = vi.hoisted(() => ({
  routeUser: { id: "owner", name: "Owner", email: "owner@synthetic.test", role: "super_admin" as string },
  admin: {
    overview: vi.fn(),
    users: vi.fn(),
    deleteUser: vi.fn(),
    exams: vi.fn(),
    exam: vi.fn(),
    setExamVisibility: vi.fn(),
    deleteExam: vi.fn(),
    classes: vi.fn(),
    deleteClass: vi.fn(),
    sessions: vi.fn(),
    closeSession: vi.fn(),
    submissions: vi.fn(),
    materials: vi.fn(),
    audit: vi.fn()
  }
}))

vi.mock("../../lib/api", () => ({ api: { admin } }))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useRouteContext: () => ({ user: routeUser })
  }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>
}))

const overview = {
  teachers: 2,
  exams: 3,
  publicSheets: 1,
  questions: 30,
  classes: 1,
  students: 20,
  templates: 0,
  sessions: 1,
  submissions: 5,
  materials: 0
}

const teacher = {
  id: "guru-1",
  name: "Guru Satu",
  email: "guru1@synthetic.test",
  role: "teacher",
  school: "SDN Sintetis",
  schoolAddress: null,
  emailVerified: true,
  providers: ["google"],
  examCount: 3,
  classCount: 1,
  lastLoginAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z"
}

function renderAdmin() {
  const Component = (Route as unknown as { options: { component: () => ReactNode } }).options.component
  return render(
    <ToastProvider>
      <Component />
    </ToastProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  routeUser.role = "super_admin"
  admin.overview.mockResolvedValue(Either.right(overview))
  admin.users.mockResolvedValue(Either.right({ items: [teacher], nextOffset: null }))
  admin.deleteUser.mockResolvedValue(Either.right(undefined))
  admin.audit.mockResolvedValue(Either.right({ items: [], nextOffset: null }))
})

describe("/admin", () => {
  it("shows an ordinary teacher that the page is not for them, without loading admin data", () => {
    routeUser.role = "teacher"
    renderAdmin()

    expect(screen.getByRole("heading", { name: /tidak punya akses/i })).toBeInTheDocument()
    expect(admin.overview).not.toHaveBeenCalled()
  })

  it("shows the super admin counts across every teacher", async () => {
    renderAdmin()

    expect(await screen.findByRole("heading", { level: 1, name: /panel super admin/i })).toBeInTheDocument()
    const guru = await screen.findByText("Guru", { selector: "dt" })
    expect(within(guru.closest("div")!).getByText("2")).toBeInTheDocument()
  })

  it("deletes a teacher only after their email is typed", async () => {
    const user = userEvent.setup()
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Guru" }))
    await user.click(await screen.findByRole("button", { name: /hapus guru1@synthetic.test/i }))

    const dialog = await screen.findByRole("dialog")
    const confirm = within(dialog).getByRole("button", { name: /hapus permanen/i })
    expect(confirm).toBeDisabled()

    await user.type(within(dialog).getByLabelText(/ketik/i), "guru1@synthetic.test")
    expect(confirm).toBeEnabled()
    await user.click(confirm)

    await waitFor(() => expect(admin.deleteUser).toHaveBeenCalledWith("guru-1", "guru1@synthetic.test"))
  })
})
