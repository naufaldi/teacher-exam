import { brandQuestionId, type ExamWithQuestions, type Question } from "@teacher-exam/shared"
import type * as UiModule from "@teacher-exam/ui"
import { act, renderHook } from "@testing-library/react"
import { Either } from "effect"
import { useRef, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiClientError } from "../../lib/api-errors.js"
import { apiOk, pendingApiOk } from "../../lib/api-test-utils.js"
import { api } from "../../lib/api.js"
import { questionComposeApi } from "../../lib/api/question-compose.js"
import { examDraftStore } from "../../lib/exam-draft-store.js"
import type { QuestionStatus } from "../../lib/review-config.js"
import { makeExamWithQuestions, makeMcqSingle } from "../../test/fixtures/exam.js"
import { useQuestionCompose } from "../use-question-compose.js"

const mockToast = vi.fn()

vi.mock("@teacher-exam/ui", async (importOriginal) => {
  const orig = await importOriginal<typeof UiModule>()
  return { ...orig, useToast: () => ({ toast: mockToast }) }
})
vi.mock("../../lib/api/question-compose.js", () => ({
  questionComposeApi: { add: vi.fn(), remove: vi.fn(), reorder: vi.fn() }
}))

const base = makeExamWithQuestions("e1", { questionCount: 3 })
const [q1, q2, q3] = base.questions as [Question, Question, Question]
const failed: Question = { ...q2, generationFailed: true, validationStatus: "needs_review" }
const written = { ...makeMcqSingle(4, "b", { examId: "e1" }), id: brandQuestionId("new") }
const sheet = (questions: Array<Question>): ExamWithQuestions => ({
  ...base,
  questions: questions.map((q, i) => ({ ...q, number: i + 1 }))
})
const fail = (status: number) =>
  Promise.resolve(Either.left(new ApiClientError({ message: "Gagal uji", code: "X", status })))

function setup(questions: Array<Question> = [q1, failed, q3], exam: ExamWithQuestions = base) {
  examDraftStore.setQuestions(questions)
  examDraftStore.setGenerationState({ generationIncomplete: true, failedQuestionNumbers: [2] })
  const onWritten = vi.fn()
  const hook = renderHook(() => {
    const [statuses, setStatuses] = useState<Record<string, QuestionStatus>>({
      "q-1": "rejected",
      "q-2": "pending",
      "q-3": "accepted"
    })
    const [failedRegen, setFailedRegen] = useState(new Set(["q-2"]))
    const snapshots = useRef<Record<string, Question>>({ "q-3": q3 })
    const compose = useQuestionCompose({
      exam,
      mode: "slow",
      locked: false,
      filtered: false,
      setStatuses,
      setFailedRegen,
      snapshots,
      onWritten
    })
    return { compose, statuses, failedRegen, snapshots }
  })
  return { ...hook, onWritten }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  examDraftStore.reset()
})

describe("useQuestionCompose", () => {
  it("adds a written question as accepted and keeps other statuses", async () => {
    vi.mocked(questionComposeApi.add).mockReturnValue(apiOk(sheet([q1, failed, q3, written])))
    const { onWritten, result } = setup()
    act(() => result.current.compose.openAdd())
    await act(() => result.current.compose.save(written))

    expect(questionComposeApi.add).toHaveBeenCalledWith("e1", {
      _tag: "mcq_single",
      text: written.text,
      options: written.options,
      correct: "b"
    })
    expect(examDraftStore.getSnapshot().questions).toHaveLength(4)
    expect(result.current.statuses).toEqual({ "q-1": "rejected", "q-2": "pending", "q-3": "accepted", new: "accepted" })
    expect(result.current.compose.dialog).toEqual({ kind: "closed" })
    expect(onWritten).toHaveBeenCalled()
  })

  it("keeps the editor open when saving fails", async () => {
    vi.mocked(questionComposeApi.add).mockReturnValue(fail(500))
    const { result } = setup()
    act(() => result.current.compose.openAdd())
    await act(() => result.current.compose.save(written))
    expect(result.current.compose.dialog.kind).toBe("add")
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "error", description: "Gagal uji" }))
  })

  it("deletes after confirmation and drops the question's state", async () => {
    vi.mocked(questionComposeApi.remove).mockReturnValue(apiOk(sheet([q1, q3])))
    const { result } = setup()
    act(() => result.current.compose.askDelete(failed))
    expect(questionComposeApi.remove).not.toHaveBeenCalled()
    await act(() => result.current.compose.confirmDelete())

    expect(questionComposeApi.remove).toHaveBeenCalledWith("q-2")
    expect(result.current.statuses).toEqual({ "q-1": "rejected", "q-3": "accepted" })
    expect(result.current.failedRegen.size).toBe(0)
    expect(result.current.snapshots.current["q-3"]?.number).toBe(2)
    expect(examDraftStore.getSnapshot()).toMatchObject({ generationIncomplete: false, failedQuestionNumbers: [] })
  })

  it("moves a question and renumbers the failed list", async () => {
    vi.mocked(questionComposeApi.reorder).mockReturnValue(apiOk(sheet([failed, q1, q3])))
    const { result } = setup()
    await act(() => result.current.compose.move("q-2", -1))
    expect(questionComposeApi.reorder).toHaveBeenCalledWith("e1", ["q-2", "q-1", "q-3"])
    expect(examDraftStore.getSnapshot()).toMatchObject({ generationIncomplete: true, failedQuestionNumbers: [1] })
  })

  it("ignores moves past the edges and overlapping requests", async () => {
    const pending = pendingApiOk(sheet([q2, q1, q3]))
    vi.mocked(questionComposeApi.reorder).mockReturnValue(pending.promise)
    const { result } = setup([q1, q2, q3])
    await act(() => result.current.compose.move("q-1", -1))
    expect(questionComposeApi.reorder).not.toHaveBeenCalled()
    let first: Promise<void> = Promise.resolve()
    act(() => {
      first = result.current.compose.move("q-1", 1)
      void result.current.compose.move("q-1", 1)
    })
    expect(result.current.compose.busy).toBe(true)
    await act(async () => {
      pending.resolve()
      await first
    })
    expect(questionComposeApi.reorder).toHaveBeenCalledTimes(1)
    expect(result.current.compose.busy).toBe(false)
  })

  it("reloads the sheet when the server reports a conflict", async () => {
    vi.mocked(questionComposeApi.reorder).mockReturnValue(fail(409))
    vi.spyOn(api.exams, "get").mockReturnValue(apiOk(sheet([q3, q1])))
    const { result } = setup([q1, q2, q3])
    await act(() => result.current.compose.move("q-1", 1))
    expect(examDraftStore.getSnapshot().questions.map((q) => q.id)).toEqual(["q-3", "q-1"])
    expect(result.current.statuses).toEqual({ "q-3": "accepted", "q-1": "rejected" })
  })

  it("saves a hand-written failed question through PATCH as accepted", async () => {
    const patch = vi.spyOn(api.questions, "patch").mockReturnValue(apiOk({ ...q2, status: "accepted" }))
    const { result } = setup()
    act(() => result.current.compose.openWrite(failed))
    await act(() => result.current.compose.save({ ...written, id: q2.id }))

    expect(patch).toHaveBeenCalledWith("q-2", {
      _tag: "mcq_single",
      text: written.text,
      options: written.options,
      correct: "b",
      status: "accepted"
    })
    expect(result.current.statuses["q-2"]).toBe("accepted")
    expect(result.current.failedRegen.size).toBe(0)
    expect(examDraftStore.getSnapshot()).toMatchObject({ generationIncomplete: false, failedQuestionNumbers: [] })
  })

  it("is available only on the owner's draft", () => {
    expect(setup().result.current.compose.enabled).toBe(true)
    expect(setup([], { ...base, status: "final" }).result.current.compose.enabled).toBe(false)
    const { userId: _userId, ...foreign } = base
    expect(setup([], foreign).result.current.compose.enabled).toBe(false)
  })
})
