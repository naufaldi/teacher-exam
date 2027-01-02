import type { McqSingleQuestion } from "@teacher-exam/shared"
import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { makeMcqSingle } from "../../../test/fixtures/exam.js"
import { openReview, saveEditedText } from "./interactions.js"
import {
  mockApiResolvedValueOnce,
  mockExamsFinalize,
  mockQuestionsPatch,
  mockQuestionsRegenerate,
  mockQuestionsUndoRegenerate,
  mockToast
} from "./setup.js"

const clean: McqSingleQuestion = { ...makeMcqSingle(1), text: "Soal bersih" }

function flagged(number = 1): McqSingleQuestion {
  return {
    ...makeMcqSingle(number),
    status: "pending",
    validationStatus: "needs_review",
    validationReason: "Pilihan jawaban kembar.",
    qualityFindings: [{ code: "duplicate_options", message: "Pilihan jawaban kembar." }]
  }
}

describe("ReviewPage — inline review reason", () => {
  it.each(["fast", "slow"] as const)("replaces immediately with the reason in %s mode", async (mode) => {
    const user = userEvent.setup()
    await openReview(mode, [flagged()])
    expect(screen.getByTestId("review-reason-1")).toHaveTextContent("Pilihan jawaban kembar.")
    mockApiResolvedValueOnce(mockQuestionsRegenerate, clean)
    await user.click(screen.getByTestId("fix-question-1"))
    expect(mockQuestionsRegenerate).toHaveBeenCalledWith("q-1", { hint: "Pilihan jawaban kembar." })
    expect(await screen.findByText("Soal bersih")).toBeInTheDocument()
    expect(screen.queryByTestId("review-reason-1")).not.toBeInTheDocument()
  })

  it("opens the prefilled dialog when the question has a figure", async () => {
    const user = userEvent.setup()
    await openReview("fast", [{ ...flagged(), figure: { type: "circle", radius: 7, label: "r = 7 cm" } }])
    await user.click(screen.getByTestId("fix-question-1"))
    expect(await screen.findByTestId("regenerate-hint")).toHaveValue("Pilihan jawaban kembar.")
    expect(screen.getByTestId("regenerate-image-warning")).toBeInTheDocument()
    expect(mockQuestionsRegenerate).not.toHaveBeenCalled()
  })

  it("remembers the reason when the one-tap fix fails", async () => {
    const user = userEvent.setup()
    await openReview("slow", [flagged()])
    mockQuestionsRegenerate.mockRejectedValueOnce(new Error("gagal"))
    await user.click(screen.getByTestId("fix-question-1"))
    await user.click(await screen.findByRole("button", { name: "Coba lagi" }))
    expect(await screen.findByTestId("regenerate-hint")).toHaveValue("Pilihan jawaban kembar.")
  })
})

describe("ReviewPage — flagged questions in fast mode", () => {
  it("shows flagged questions as pending and accepts one", async () => {
    const user = userEvent.setup()
    await openReview("fast", [flagged(), makeMcqSingle(2, "a", { status: "pending" })])
    expect(screen.getAllByText("1 dari 2 soal diterima · 1 menunggu persetujuan")).toHaveLength(2)
    expect(screen.getByTestId("quality-pending-1")).toHaveTextContent("Menunggu persetujuan")
    expect(screen.queryByTestId("accept-question-2")).not.toBeInTheDocument()
    expect(screen.getByTestId("validate-curriculum-btn")).toHaveTextContent("Periksa kurikulum")

    mockApiResolvedValueOnce(mockQuestionsPatch, { ...flagged(), status: "accepted" })
    await user.click(screen.getByRole("button", { name: "Terima" }))
    expect(mockQuestionsPatch).toHaveBeenCalledWith("q-1", { status: "accepted" })
    expect(screen.queryByTestId("quality-pending-1")).not.toBeInTheDocument()
    expect(screen.getAllByText("2 soal auto-diterima")).toHaveLength(2)
  })

  it("accepts all flagged questions without touching placeholders", async () => {
    const user = userEvent.setup()
    await openReview("fast", [flagged(1), flagged(2), { ...makeMcqSingle(3), generationFailed: true }])
    mockApiResolvedValueOnce(mockQuestionsPatch, flagged(1))
    mockApiResolvedValueOnce(mockQuestionsPatch, flagged(2))
    await user.click(screen.getByRole("button", { name: "Terima semua" }))
    expect(mockQuestionsPatch.mock.calls.map((c) => c[0])).toEqual(["q-1", "q-2"])
    expect(screen.queryByTestId("accept-all-flagged")).not.toBeInTheDocument()
  })

  it("stops preview with a toast until flagged questions are accepted", async () => {
    const user = userEvent.setup()
    await openReview("fast", [flagged()])
    await user.click(screen.getByRole("button", { name: /finalisasi & preview/i }))
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "warning", title: "Masih ada soal yang perlu ditinjau" })
    )
    expect(mockExamsFinalize).not.toHaveBeenCalled()
    expect(mockQuestionsPatch).not.toHaveBeenCalled()
  })

  it("shows a flagged replacement as pending and restores the earlier status on undo", async () => {
    const user = userEvent.setup()
    await openReview("fast", [clean])
    mockApiResolvedValueOnce(mockQuestionsRegenerate, flagged())
    await user.click(screen.getByTestId("replace-question-1"))
    await user.click(await screen.findByTestId("regenerate-confirm"))
    expect(await screen.findByTestId("quality-pending-1")).toBeInTheDocument()

    mockApiResolvedValueOnce(mockQuestionsUndoRegenerate, clean)
    await user.click(screen.getByTestId("undo-replace-1"))
    expect(await screen.findByText("Soal bersih")).toBeInTheDocument()
    expect(screen.queryByTestId("quality-pending-1")).not.toBeInTheDocument()
  })

  it.each(["fast", "slow"] as const)("applies cleared validation after an edit in %s mode", async (mode) => {
    const user = userEvent.setup()
    await openReview(mode, [flagged()])
    expect(screen.getByTestId("review-reason-1")).toBeInTheDocument()
    mockApiResolvedValueOnce(mockQuestionsPatch, { ...clean, status: "pending" })
    await user.click(screen.getByRole("button", { name: mode === "fast" ? "Edit cepat soal 1" : "Edit" }))
    await saveEditedText(user, "Soal bersih")
    await waitFor(() => expect(screen.queryByTestId("review-reason-1")).not.toBeInTheDocument())
    expect(screen.queryByTestId("curriculum-badge-needs_review")).not.toBeInTheDocument()
    expect(screen.queryByTestId("quality-pending-1")).not.toBeInTheDocument()
    if (mode === "fast") expect(screen.getByRole("button", { name: /finalisasi & preview/i })).toBeEnabled()
  })
})
