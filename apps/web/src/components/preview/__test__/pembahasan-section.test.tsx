import type { ExamDetailResponse } from "@teacher-exam/shared"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { Either } from "effect"
import { beforeEach, expect, it, vi } from "vitest"
import type { DiscussionStreamOptions } from "../../../lib/api/discussion.js"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { PembahasanSection } from "../pembahasan-section.js"

type Stream = (
  id: string,
  onDone: (exam: ExamDetailResponse) => void,
  onError: (message: string) => void,
  options?: DiscussionStreamOptions
) => Promise<unknown>

const { saveDiscussion, streamDiscussion } = vi.hoisted(() => ({
  streamDiscussion: vi.fn<Stream>(),
  saveDiscussion: vi.fn()
}))

vi.mock("../../../lib/api.js", async (importOriginal) => ({
  ...await importOriginal<object>(),
  api: { exams: { streamDiscussion, saveDiscussion } }
}))

const exam = (overrides: Partial<ExamDetailResponse> = {}) =>
  makeExamWithQuestions(["Pecahan"], { overrides: { status: "final", ...overrides } })

beforeEach(() => {
  vi.resetAllMocks()
})

it("shows text as it arrives and offers a retry after a failure", () => {
  streamDiscussion.mockReturnValue(new Promise(() => {}))
  render(<PembahasanSection exam={exam()} />)
  fireEvent.click(screen.getByRole("button", { name: "Generate Pembahasan" }))
  const [, , onError, options] = streamDiscussion.mock.calls[0]!

  act(() => options?.onChunk?.("Langkah pertama"))
  expect(screen.getByText("Langkah pertama")).toBeInTheDocument()

  act(() => onError("Pembahasan terputus."))
  expect(screen.queryByText("Langkah pertama")).not.toBeInTheDocument()
  expect(screen.getByRole("alert")).toHaveTextContent("Pembahasan terputus.")
  expect(screen.getByRole("button", { name: "Coba Lagi" })).toBeEnabled()
})

it("warns about stale pembahasan and regenerates after confirmation", () => {
  streamDiscussion.mockImplementation(async (_id, onDone) => onDone(exam({ discussionMd: "Versi baru" })))
  render(<PembahasanSection exam={exam({ discussionMd: "Versi lama", discussionStale: true })} />)
  expect(screen.getByText(/Soal sudah berubah/)).toBeInTheDocument()

  fireEvent.click(screen.getByRole("button", { name: "Buat ulang" }))
  expect(streamDiscussion).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Ganti pembahasan" }))

  expect(streamDiscussion.mock.calls[0]?.[3]).toMatchObject({ replace: true })
  expect(screen.getByText("Versi baru")).toBeInTheDocument()
  expect(screen.queryByText(/Soal sudah berubah/)).not.toBeInTheDocument()
})

it("keeps the old text when regeneration fails", () => {
  streamDiscussion.mockImplementation(async (_id, _onDone, onError) => onError("Gagal."))
  render(<PembahasanSection exam={exam({ discussionMd: "Versi lama" })} />)
  fireEvent.click(screen.getByRole("button", { name: "Buat ulang" }))
  fireEvent.click(screen.getByRole("button", { name: "Ganti pembahasan" }))
  expect(screen.getByText("Versi lama")).toBeInTheDocument()
  expect(screen.getByRole("alert")).toHaveTextContent("Gagal.")
})

it("saves a hand edit", async () => {
  saveDiscussion.mockResolvedValue(Either.right(exam({ discussionMd: "Versi guru" })))
  render(<PembahasanSection exam={exam({ discussionMd: "Versi lama", discussionStale: true })} />)
  fireEvent.click(screen.getByRole("button", { name: "Edit pembahasan" }))
  fireEvent.change(screen.getByLabelText("Teks pembahasan"), { target: { value: "Versi guru" } })
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }))

  await waitFor(() => expect(screen.queryByLabelText("Teks pembahasan")).not.toBeInTheDocument())
  expect(saveDiscussion).toHaveBeenCalledWith("exam-preview", "Versi guru")
  expect(screen.getByText("Versi guru")).toBeInTheDocument()
  expect(screen.queryByText(/Soal sudah berubah/)).not.toBeInTheDocument()
})
