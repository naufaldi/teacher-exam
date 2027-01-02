import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, test } from "vitest"
import { ApiClientError } from "../../../lib/api-errors.js"
import { makeExamWithCompleteMetadata } from "./fixtures.js"
import {
  getLoader,
  mockApiResolvedValueOnce,
  mockExamsFinalize,
  mockExamsGet,
  mockNavigate,
  mockToast,
  renderReviewPage,
  setReviewSearch
} from "./setup.js"

test("explains which question still needs to be made when the server refuses to finalize", async () => {
  const user = userEvent.setup()
  const message = "Soal nomor 20 belum berhasil dibuat. Buat ulang atau tulis soal itu sebelum finalisasi."
  mockExamsFinalize.mockRejectedValueOnce(
    new ApiClientError({
      message,
      code: "FINALIZE_NOT_ALLOWED",
      status: 422,
      details: { pendingCount: 0, rejectedCount: 0, failedQuestionNumbers: [20] }
    })
  )
  setReviewSearch({ mode: "fast", examId: "E" })
  mockApiResolvedValueOnce(mockExamsGet, makeExamWithCompleteMetadata("E"))
  await getLoader()({ deps: { examId: "E" } })

  renderReviewPage()
  await user.click(screen.getByRole("button", { name: /finalisasi & preview/i }))

  await waitFor(() => {
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "error", title: "Gagal finalisasi", description: message })
    )
  })
  expect(mockNavigate).not.toHaveBeenCalledWith(expect.objectContaining({ to: "/preview" }))
})
