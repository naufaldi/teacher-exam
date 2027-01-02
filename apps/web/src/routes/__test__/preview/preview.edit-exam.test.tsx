import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { Either } from "effect"
import { beforeEach, expect, it } from "vitest"
import { NetworkClientError } from "../../../lib/api-errors.js"
import { makeExam, makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { mockExamsDuplicate, mockNavigate, previewTestCtx, renderPreviewPage } from "./setup.js"

beforeEach(() => {
  previewTestCtx.mockLoaderData = makeExamWithQuestions(["Pecahan"], { overrides: { status: "final" } })
})

function confirmEdit() {
  renderPreviewPage()
  fireEvent.click(screen.getByRole("button", { name: "Edit lembar" }))
  expect(mockExamsDuplicate).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Edit salinan" }))
}

it("goes back to Riwayat", () => {
  renderPreviewPage()
  fireEvent.click(screen.getByRole("button", { name: /Kembali ke Riwayat/ }))
  expect(mockNavigate).toHaveBeenCalledWith({ to: "/history" })
})

it("opens an editable copy in Review after confirmation", async () => {
  mockExamsDuplicate.mockResolvedValue(Either.right(makeExam({ id: "copy", reviewMode: "slow" })))
  confirmEdit()
  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith({ to: "/review", search: { examId: "copy", mode: "slow" } })
  )
  expect(mockExamsDuplicate).toHaveBeenCalledWith("exam-preview")
})

it("stays on Preview and explains when the copy fails", async () => {
  mockExamsDuplicate.mockResolvedValue(Either.left(new NetworkClientError({ message: "x" })))
  confirmEdit()
  expect(await screen.findByRole("alert")).toHaveTextContent("Gagal membuka salinan")
  expect(mockNavigate).not.toHaveBeenCalled()
})

it("hides owner actions on another teacher's sheet", () => {
  const { userId: _owner, ...shared } = makeExamWithQuestions(["Pecahan"], {
    overrides: { status: "final", discussionMd: "Isi pembahasan", discussionStale: true }
  })
  previewTestCtx.mockLoaderData = shared
  renderPreviewPage()
  expect(screen.getByText("Isi pembahasan")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /Edit lembar|Edit pembahasan|Buat ulang/ })).not.toBeInTheDocument()
  expect(screen.queryByText(/Soal sudah berubah/)).not.toBeInTheDocument()
})
