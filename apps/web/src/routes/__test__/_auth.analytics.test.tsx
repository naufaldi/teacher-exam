import { screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, renderRoute } from "../../__test__/render-route.js"
import { Route } from "../_auth.analytics.js"

const analytics = {
  examId: "exam-1",
  examTitle: "Bahasa Indonesia Kelas 5",
  sessionCount: 1,
  participantCount: 0,
  averageScore: 0,
  completionRate: 0,
  scoreDistribution: [],
  perQuestion: []
}

const open = (reply: unknown) =>
  renderRoute(Route, "/analytics?examId=exam-1", { "GET /api/analytics/exams/exam-1": reply })

describe("Analytics route", () => {
  it("asks the teacher to pick an exam when none is selected", async () => {
    const { calls } = await renderRoute(Route, "/analytics")
    await screen.findByText("Pilih ujian untuk melihat analitik")
    expect(calls).toEqual([])
  })

  it.each([
    [analytics, "Belum ada nilai"],
    [apiError(500), "Gagal memuat analitik"]
  ])("explains an empty or failed result (%#)", async (reply, message) => {
    await open(reply)
    await screen.findByText(message)
  })

  it("shows graded results with readable question types and no answer-key download", async () => {
    await open({
      ...analytics,
      participantCount: 2,
      averageScore: 65,
      completionRate: 100,
      scoreDistribution: [{ range: "0-20", count: 0 }, { range: "61-80", count: 1 }, { range: "81-100", count: 1 }],
      perQuestion: [{ questionId: "q-1", number: 1, type: "mcq_single", answeredCount: 2, correctRate: 50 }]
    })
    await screen.findByText("Pilihan ganda")
    expect(screen.getByText("65")).toBeInTheDocument()
    expect(screen.getByText("50%")).toBeInTheDocument()
    expect(screen.queryByText(/exam-1/)).toBeNull()
    expect(screen.queryByRole("button", { name: /unduh rekap/i })).toBeNull()
  })
})
