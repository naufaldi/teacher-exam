import type * as TanStackRouter from "@tanstack/react-router"
import { ToastProvider } from "@teacher-exam/ui"
import { fireEvent, render, screen } from "@testing-library/react"
import type { ComponentType } from "react"
import { expect, it, vi } from "vitest"
import { apiOk } from "../../lib/api-test-utils.js"
import { makeExam } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.history.js"

const mocks = vi.hoisted(() => ({ list: vi.fn(), patch: vi.fn() }))

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof TanStackRouter>()),
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  useNavigate: () => vi.fn()
}))

vi.mock("../../lib/api.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  api: { exams: { list: mocks.list, patch: mocks.patch } }
}))

it("renames a sheet from Riwayat and keeps its question count", async () => {
  const exam = makeExam({ id: "e1", title: "Lama", questionCount: 17 })
  mocks.list.mockImplementation(() => apiOk([exam]))
  mocks.patch.mockImplementation(() => apiOk({ ...exam, title: "Baru", questionCount: undefined, questions: [] }))
  const Page = Route.options.component as ComponentType
  render(
    <ToastProvider>
      <Page />
    </ToastProvider>
  )
  fireEvent.click(await screen.findByRole("button", { name: "Ganti nama" }))
  fireEvent.change(screen.getByLabelText("Nama lembar"), { target: { value: "Baru" } })
  fireEvent.click(screen.getByRole("button", { name: "Simpan nama" }))
  expect(await screen.findByRole("button", { name: "Baru" })).toBeInTheDocument()
  expect(mocks.patch).toHaveBeenCalledWith("e1", { title: "Baru" })
  expect(screen.getByText("17")).toBeInTheDocument()
})

it("keeps row actions available on small screens", async () => {
  mocks.list.mockImplementation(() => apiOk([makeExam({ id: "e1" })]))
  const Page = Route.options.component as ComponentType
  render(
    <ToastProvider>
      <Page />
    </ToastProvider>
  )
  const cell = (await screen.findByRole("button", { name: "Aksi lain" })).closest("td")
  expect(cell).not.toHaveClass("hidden")
  expect(screen.getByRole("columnheader", { name: "Aksi" })).not.toHaveClass("hidden")
})
