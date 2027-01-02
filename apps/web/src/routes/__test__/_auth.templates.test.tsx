import type * as TanStackRouter from "@tanstack/react-router"
import { ToastProvider } from "@teacher-exam/ui"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { mockApiFailOnce, mockApiResolvedValueOnce } from "../../lib/api-test-utils.js"
import { api, ApiError } from "../../lib/api.js"
import { Route } from "../_auth.templates.js"

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const orig = await importOriginal<typeof TanStackRouter>()
  return {
    ...orig,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      options: opts
    }),
    Link: ({
      children,
      to
    }: {
      children: React.ReactNode
      to: string
    }) => <a href={to}>{children}</a>,
    useNavigate: () => vi.fn()
  }
})

function renderRoute() {
  const Component = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  return render(
    <ToastProvider>
      <Component />
    </ToastProvider>
  )
}

describe("Templates route", () => {
  it("keeps a template and reports the error when deleting fails", async () => {
    mockApiResolvedValueOnce(vi.spyOn(api.templates, "list"), [{
      id: "tpl-1",
      userId: "guru-1",
      name: "Seni",
      description: null,
      config: {
        sourceMode: "pdf_guru",
        subjectLabel: "Seni Budaya",
        grade: 4,
        difficulty: "mudah",
        topics: ["Alat musik tradisional"],
        freeTopic: "Alat musik tradisional",
        reviewMode: "fast"
      },
      usageCount: 0,
      createdAt: "2026-12-28T03:00:00.000Z",
      updatedAt: "2026-12-28T03:00:00.000Z"
    }])
    mockApiFailOnce(vi.spyOn(api.templates, "remove"), new ApiError({ code: "X", status: 500, message: "Gagal" }))
    renderRoute()
    expect(screen.getByRole("heading", { level: 1, name: "Template Generate" })).toBeInTheDocument()
    const item = within(await screen.findByRole("listitem", { name: "Seni" }))
    expect(item.getByText("Seni Budaya · Kelas 4")).toBeInTheDocument()
    expect(item.getByText("PDF saya saja")).toBeInTheDocument()

    fireEvent.click(item.getByRole("button", { name: "Hapus" }))
    fireEvent.click(screen.getByRole("button", { name: "Ya, hapus" }))
    expect(await screen.findByText("Template gagal dihapus. Coba lagi.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Batal" }))
    expect(screen.getByRole("listitem", { name: "Seni" })).toBeInTheDocument()
  })
})
