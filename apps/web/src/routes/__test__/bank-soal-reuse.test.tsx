import type * as TanStackRouter from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ComponentType } from "react"
import { beforeEach, expect, it, vi } from "vitest"
import { apiOk } from "../../lib/api-test-utils.js"
import { makeExamWithQuestions } from "../../test/fixtures/exam.js"
import { Route as BankRoute } from "../_auth.bank-soal.js"
import { Route as PreviewRoute } from "../_auth.preview.js"
import { Route as PublicRoute } from "../bank-soal-publik.js"

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), browse: vi.fn(), useSheet: vi.fn(), get: vi.fn() }))

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof TanStackRouter>()),
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  redirect: (opts: unknown) => Object.assign(new Error("redirect"), opts),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => mocks.navigate
}))

vi.mock("../../lib/api.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  api: {
    bank: { browseSheets: mocks.browse, browsePublicSheets: mocks.browse, useSheet: mocks.useSheet },
    exams: { get: mocks.get },
    me: { get: () => Promise.reject(new Error("offline")) }
  }
}))

const sheet = {
  id: "exam-1",
  userId: "user-1",
  authorName: "Guru",
  title: "Lembar Energi",
  subject: "ipas",
  subjectLabel: null,
  grade: 5,
  topics: ["Energi"],
  difficulty: "sedang",
  examType: "formatif",
  status: "final",
  isPublic: true,
  questionCount: 10,
  bankedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z"
}

function renderRoute(route: { options: { component?: unknown } }) {
  const Page = route.options.component as ComponentType
  render(<Page />)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.browse.mockImplementation(() => apiOk({ data: [sheet], total: 1, page: 1, limit: 8 }))
  mocks.useSheet.mockImplementation(() => apiOk({ examId: "copy-1", reviewMode: "slow" }))
})

it("opens the reused sheet in Review with its mode", async () => {
  renderRoute(BankRoute)
  fireEvent.click(await screen.findByRole("button", { name: "Pakai lembar" }))
  await waitFor(() => {
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/review", search: { examId: "copy-1", mode: "slow" } })
  })
})

it.each([["signed-in", BankRoute], ["public", PublicRoute]])(
  "offers grades 1-6 and no popularity sort on the %s bank",
  async (_, route) => {
    renderRoute(route)
    const grade = await screen.findByLabelText("Filter kelas")
    expect(within(grade).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Semua kelas",
      ...[1, 2, 3, 4, 5, 6].map((n) => `Kelas ${n}`)
    ])
    expect(screen.queryByRole("option", { name: "Terpopuler" })).not.toBeInTheDocument()
    fireEvent.change(grade, { target: { value: "2" } })
    await waitFor(() => expect(mocks.browse).toHaveBeenLastCalledWith(expect.objectContaining({ grade: 2 })))
  }
)

it("redirects a draft from Preview to Review", async () => {
  mocks.get.mockImplementation(() => apiOk(makeExamWithQuestions("draft-1", { reviewMode: "slow" })))
  const loader = PreviewRoute.options.loader as unknown as (ctx: unknown) => Promise<unknown>
  await expect(loader({ deps: { examId: "draft-1" } })).rejects.toMatchObject({
    to: "/review",
    search: { examId: "draft-1", mode: "slow" }
  })
})
