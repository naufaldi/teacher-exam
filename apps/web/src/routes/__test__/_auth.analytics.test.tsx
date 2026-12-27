import type * as TanStackRouter from "@tanstack/react-router"
import type { ExamAnalyticsResponse } from "@teacher-exam/shared"
import { ToastProvider } from "@teacher-exam/ui"
import { render, screen } from "@testing-library/react"
import { Either } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Route } from "../_auth.analytics.js"

const { mockAnalytics, searchState } = vi.hoisted(() => ({
  mockAnalytics: vi.fn(),
  searchState: { examId: "exam-1" as string | undefined }
}))

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const orig = await importOriginal<typeof TanStackRouter>()
  return {
    ...orig,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      options: opts,
      useSearch: ({ select }: { select?: (s: unknown) => unknown } = {}) => select ? select(searchState) : searchState
    }),
    Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
    useNavigate: () => vi.fn()
  }
})

vi.mock("../../lib/api.js", async (importOriginal) => {
  const orig = await importOriginal<Record<string, unknown>>()
  return {
    ...orig,
    api: {
      ...(orig["api"] as Record<string, unknown>),
      analytics: { getByExam: (...args: Array<unknown>) => mockAnalytics(...args) }
    }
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

function analytics(overrides: Partial<ExamAnalyticsResponse> = {}): ExamAnalyticsResponse {
  return {
    examId: "exam-1" as ExamAnalyticsResponse["examId"],
    examTitle: "Bahasa Indonesia Kelas 5",
    sessionCount: 1,
    participantCount: 0,
    averageScore: 0,
    completionRate: 0,
    scoreDistribution: [],
    perQuestion: [],
    ...overrides
  }
}

describe("Analytics route", () => {
  beforeEach(() => {
    mockAnalytics.mockReset()
    searchState.examId = "exam-1"
  })

  it("asks the teacher to pick an exam when none is selected", () => {
    searchState.examId = undefined
    renderRoute()
    expect(screen.getByText("Pilih ujian untuk melihat analitik")).toBeInTheDocument()
    expect(mockAnalytics).not.toHaveBeenCalled()
  })

  it("explains that results appear after grading when nobody has been graded", async () => {
    mockAnalytics.mockResolvedValue(Either.right(analytics()))
    renderRoute()
    expect(await screen.findByText("Belum ada nilai")).toBeInTheDocument()
    expect(mockAnalytics).toHaveBeenCalledWith("exam-1")
  })

  it("shows graded results with readable question types and no answer-key download", async () => {
    mockAnalytics.mockResolvedValue(Either.right(analytics({
      participantCount: 2,
      averageScore: 65,
      completionRate: 100,
      scoreDistribution: [{ range: "0-20", count: 0 }, { range: "61-80", count: 1 }, { range: "81-100", count: 1 }],
      perQuestion: [{
        questionId: "q-1" as never,
        number: 1,
        type: "mcq_single",
        answeredCount: 2,
        correctRate: 50
      }]
    })))
    renderRoute()
    expect(await screen.findByText("Pilihan ganda")).toBeInTheDocument()
    expect(screen.getByText("65")).toBeInTheDocument()
    expect(screen.getByText("50%")).toBeInTheDocument()
    expect(screen.queryByText(/exam-1/)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /unduh rekap/i })).not.toBeInTheDocument()
  })
})
