import { screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { api } from "../../../lib/api.js"
import { examDraftStore } from "../../../lib/exam-draft-store.js"
import { makeExamWithQuestions } from "./fixtures.js"
import { getLoader, mockApiResolvedValueOnce, mockExamsGet, renderReviewPage } from "./setup.js"

describe("ReviewPage — loader", () => {
  it("calls api.exams.get and seeds examDraftStore when examId is present", async () => {
    mockApiResolvedValueOnce(mockExamsGet, makeExamWithQuestions("exam_123"))

    const loader = getLoader()
    await loader({ deps: { examId: "exam_123" } })

    expect(mockExamsGet).toHaveBeenCalledWith("exam_123")
    const { questions } = examDraftStore.getSnapshot()
    expect(questions).toHaveLength(20)
    expect(questions[0]?.text).toBe("Question 1")
  })

  it("throws redirect to /dashboard when examId is absent", async () => {
    const loader = getLoader()
    await expect(loader({ deps: {} })).rejects.toMatchObject({ isRedirect: true, to: "/dashboard" })
  })
})

describe("ReviewPage — loader school name", () => {
  it("prefills Nama Sekolah from the profile when the exam has none", async () => {
    mockApiResolvedValueOnce(mockExamsGet, { ...makeExamWithQuestions("exam_789"), schoolName: null })
    mockApiResolvedValueOnce(vi.spyOn(api.me, "get"), { school: "SD Negeri 1 Melati" })

    await getLoader()({ deps: { examId: "exam_789" } })

    expect(examDraftStore.getSnapshot().metadata.schoolName).toBe("SD Negeri 1 Melati")
  })

  it("keeps the school already saved on the exam", async () => {
    mockApiResolvedValueOnce(mockExamsGet, { ...makeExamWithQuestions("exam_790"), schoolName: "SD Negeri 3 Cempaka" })

    await getLoader()({ deps: { examId: "exam_790" } })

    expect(examDraftStore.getSnapshot().metadata.schoolName).toBe("SD Negeri 3 Cempaka")
  })
})

describe("ReviewPage — component", () => {
  it("renders questions seeded by loader (not mock data)", async () => {
    mockApiResolvedValueOnce(mockExamsGet, makeExamWithQuestions("exam_456"))
    await getLoader()({ deps: { examId: "exam_456" } })

    renderReviewPage()
    expect(screen.getByText("Question 1")).toBeInTheDocument()
  })
})
