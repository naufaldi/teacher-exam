import { brandQuestionId, type ExamWithQuestions, type Question } from "@teacher-exam/shared"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { apiOk } from "../../../lib/api-test-utils.js"
import { questionComposeApi } from "../../../lib/api/question-compose.js"
import { examDraftStore } from "../../../lib/exam-draft-store.js"
import { makeMcqSingle, makeTrueFalse } from "../../../test/fixtures/exam.js"
import { makeExamWithCompleteMetadata, makeExamWithQuestions } from "./fixtures.js"
import {
  mockApiResolvedValueOnce,
  mockQuestionsPatch,
  renderReviewPage,
  seedReviewLoader,
  setReviewSearch
} from "./setup.js"

vi.mock("../../../lib/api/question-compose.js", () => ({
  questionComposeApi: { add: vi.fn(), remove: vi.fn(), reorder: vi.fn() }
}))

const modes = ["fast", "slow"] as const

function makeSheet(count = 3, overrides: Partial<ExamWithQuestions> = {}): ExamWithQuestions {
  const { questions: _questions, ...meta } = makeExamWithCompleteMetadata("E")
  const exam = makeExamWithQuestions("E", { questionCount: count })
  return {
    ...meta,
    ...overrides,
    questions: overrides.questions ?? exam.questions.map((q) => ({ ...q, status: "accepted" as const }))
  }
}

function withFailed(): ExamWithQuestions {
  const exam = makeSheet()
  return {
    ...exam,
    generationIncomplete: true,
    failedQuestionNumbers: [1],
    questions: exam.questions.map((q, i) =>
      i === 0
        ? { ...q, generationFailed: true, status: "pending", validationStatus: "needs_review", validationReason: "x" }
        : q
    )
  }
}

const renumbered = (exam: ExamWithQuestions, questions: Array<Question>): ExamWithQuestions => ({
  ...exam,
  questions: questions.map((q, i) => ({ ...q, number: i + 1 }))
})

async function open(mode: "fast" | "slow", exam = makeSheet()) {
  setReviewSearch({ mode, examId: "E" })
  await seedReviewLoader("E", exam)
  renderReviewPage()
  return userEvent.setup()
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const fill = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })

async function fillMcq() {
  const dialog = await screen.findByRole("dialog")
  for (const input of within(dialog).getAllByRole("textbox")) fill(input, "Isi guru")
  return dialog
}

beforeEach(() => {
  vi.mocked(questionComposeApi.add).mockReset()
  vi.mocked(questionComposeApi.remove).mockReset()
  vi.mocked(questionComposeApi.reorder).mockReset()
})

describe.each(modes)("Review compose in %s mode", (mode) => {
  it("deletes a question only after confirmation", async () => {
    const exam = makeSheet()
    vi.mocked(questionComposeApi.remove).mockReturnValue(apiOk(renumbered(exam, exam.questions.slice(1))))
    const user = await open(mode, exam)

    await user.click(button("Hapus soal 1"))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Batal" }))
    expect(questionComposeApi.remove).not.toHaveBeenCalled()

    await user.click(button("Hapus soal 1"))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Hapus soal" }))
    await waitFor(() => expect(screen.queryByText("Question 1")).not.toBeInTheDocument())
    expect(questionComposeApi.remove).toHaveBeenCalledWith("q-1")
    expect(screen.getByText("2.")).toBeInTheDocument()
    expect(screen.queryByText("3.")).not.toBeInTheDocument()
    expect(button(/finalisasi & preview/i)).toBeEnabled()
  })

  it("moves questions with the keyboard and keeps focus", async () => {
    const exam = makeSheet()
    const [a, b, c] = exam.questions as [Question, Question, Question]
    vi.mocked(questionComposeApi.reorder).mockReturnValue(apiOk(renumbered(exam, [b, a, c])))
    const user = await open(mode, exam)
    expect(button("Naikkan soal 1")).toBeDisabled()
    expect(button("Turunkan soal 3")).toBeDisabled()

    button("Naikkan soal 2").focus()
    await user.keyboard("{Enter}")
    expect(questionComposeApi.reorder).toHaveBeenCalledWith("E", ["q-2", "q-1", "q-3"])
    await waitFor(() => expect(button("Turunkan soal 1")).toHaveFocus())
    expect(examDraftStore.getSnapshot().questions.map((q) => q.id)).toEqual(["q-2", "q-1", "q-3"])
  })

  it("adds a hand-written question of the chosen type", async () => {
    const exam = makeSheet()
    const added = { ...makeTrueFalse(4, [true, true, true], { examId: "E" }), id: brandQuestionId("new") }
    vi.mocked(questionComposeApi.add).mockReturnValue(apiOk(renumbered(exam, [...exam.questions, added])))
    const user = await open(mode, exam)

    await user.click(button("Tambah soal"))
    const dialog = await screen.findByRole("dialog", { name: "Tambah soal" })
    expect(button("Simpan soal")).toBeDisabled()
    fill(within(dialog).getByLabelText("Teks soal"), "Pernyataan guru")
    await user.click(within(dialog).getByRole("button", { name: "Benar/Salah" }))
    expect(within(dialog).getByLabelText("Teks soal")).toHaveValue("Pernyataan guru")
    for (const n of [1, 2, 3]) fill(within(dialog).getByPlaceholderText(`Pernyataan ${n}`), `P${n}`)
    await user.click(button("Simpan soal"))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(questionComposeApi.add).toHaveBeenCalledWith("E", {
      _tag: "true_false",
      text: "Pernyataan guru",
      statements: [1, 2, 3].map((n) => ({ text: `P${n}`, answer: true }))
    })
    expect(button("Hapus soal 4")).toBeInTheDocument()
    expect(button(/finalisasi & preview/i)).toBeEnabled()
  })

  it("writes a failed question by hand from a blank editor", async () => {
    const exam = withFailed()
    const saved = { ...makeMcqSingle(1, "a", { examId: "E" }), text: "Isi guru" }
    mockApiResolvedValueOnce(mockQuestionsPatch, saved)
    const user = await open(mode, exam)
    expect(button(/finalisasi & preview/i)).toBeDisabled()
    expect(button("Hapus soal 1")).toBeEnabled()

    await user.click(button("Tulis sendiri"))
    const dialog = await screen.findByRole("dialog")
    for (const input of within(dialog).getAllByRole("textbox")) expect(input).toHaveValue("")
    await fillMcq()
    await user.click(button("Simpan soal"))

    await waitFor(() => expect(screen.queryByTestId("generation-incomplete-banner")).not.toBeInTheDocument())
    expect(mockQuestionsPatch).toHaveBeenCalledWith("q-1", expect.objectContaining({ status: "accepted" }))
    expect(button(/finalisasi & preview/i)).toBeEnabled()
    expect(examDraftStore.getSnapshot().generationIncomplete).toBe(false)
  })

  it("hides the controls on a final sheet", async () => {
    await open(mode, makeSheet(2, { status: "final" }))
    expect(screen.queryByRole("button", { name: "Tambah soal" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Hapus soal 1" })).not.toBeInTheDocument()
  })
})

describe("Review compose limits and state", () => {
  it("explains the minimum", async () => {
    await open("slow", makeSheet(1))
    expect(button("Hapus soal 1")).toBeDisabled()
    expect(screen.getByText(/minimal 1 soal/i)).toBeInTheDocument()
  })

  it("explains the maximum", async () => {
    await open("fast", makeSheet(50))
    expect(button("Tambah soal")).toBeDisabled()
    expect(screen.getByText(/maksimal 50 soal/i)).toBeInTheDocument()
  })

  it("offers multi-answer questions", async () => {
    const user = await open("fast")
    await user.click(button("Tambah soal"))
    await user.click(await screen.findByRole("button", { name: "Pilihan ganda kompleks" }))
    const dialog = await fillMcq()
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(4)
  })
})
