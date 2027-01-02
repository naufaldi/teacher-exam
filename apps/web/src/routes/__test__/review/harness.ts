import type { ExamWithQuestions, McqSingleQuestion, Question } from "@teacher-exam/shared"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect } from "vitest"
import { type ApiCall, type FakeApi, renderRoute } from "../../../__test__/render-route.js"
import { makeExamWithQuestions, makeMcqSingle, makeProfile } from "../../../test/fixtures/exam.js"
import { Route } from "../../_auth.review.js"

afterEach(() => cleanup())

export type Mode = "fast" | "slow"
export const MODES = ["fast", "slow"] as const

export const GET = "GET /api/exams/E"
export const PATCH = "PATCH /api/exams/E"
export const FINALIZE = "POST /api/exams/E/finalize"
export const patchQ = (n = 1) => `PATCH /api/questions/q-${n}`
export const regenQ = (n = 1) => `POST /api/questions/q-${n}/regenerate`
export const undoQ = (n = 1) => `POST /api/questions/q-${n}/undo-regenerate`

export const IMAGE = { source: "svg", svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>" } as const
export const FIGURE = { type: "circle", radius: 7, label: "r = 7 cm" } as const
export const REASON = "Pilihan jawaban kembar."

/** Accepted single-choice question `q-<n>` on exam `E`. */
export const q = (n = 1, patch: Partial<McqSingleQuestion> = {}): McqSingleQuestion => ({
  ...makeMcqSingle(n, "a", { examId: "E" }),
  ...patch
})

export const pending = (n = 1, patch: Partial<McqSingleQuestion> = {}) => q(n, { status: "pending", ...patch })

export const flagged = (n = 1, patch: Partial<McqSingleQuestion> = {}) =>
  pending(n, {
    validationStatus: "needs_review",
    validationReason: REASON,
    qualityFindings: [{ code: "duplicate_options", message: REASON }],
    ...patch
  })

export const failed = (n = 1, patch: Partial<McqSingleQuestion> = {}) =>
  pending(n, { generationFailed: true, validationStatus: "needs_review", validationReason: "Schema gagal", ...patch })

/** Draft exam `E` with complete sheet details. */
export const sheet = (questions: Array<Question> = [q()], overrides: Partial<ExamWithQuestions> = {}) =>
  makeExamWithQuestions("E", {
    overrides: {
      schoolName: "SD Negeri 1",
      academicYear: "2025/2026",
      examDate: "2025-06-01",
      durationMinutes: 60,
      questions,
      ...overrides
    }
  })

/** Opens Review for `exam`; unlisted PATCH calls echo the change back. */
export async function openReview(mode: Mode, exam: ExamWithQuestions | Array<Question>, api: FakeApi = {}, query = "") {
  const loaded = Array.isArray(exam) ? sheet(exam) : exam
  const echoes = Object.fromEntries(
    loaded.questions.map((item) => [`PATCH /api/questions/${item.id}`, ({ body }: ApiCall) => ({ ...item, ...body })])
  )
  const view = await renderRoute(Route, `/review?mode=${mode}&examId=E${query}`, {
    [GET]: loaded,
    [PATCH]: ({ body }: ApiCall) => ({ ...loaded, ...body }),
    [FINALIZE]: { ...loaded, status: "final" },
    "GET /api/classes": [],
    "GET /api/me": makeProfile(),
    ...echoes,
    ...api
  })
  await screen.findByTestId("validate-curriculum-btn")
  return { ...view, writes: () => view.calls.filter((call) => !call.route.startsWith("GET")) }
}

/** Button found by its label or text, cheaper than a role query on the full page. */
export function findButton(name: string, scope: HTMLElement = document.body): HTMLButtonElement | null {
  const buttons = Array.from(scope.querySelectorAll("button"))
  return buttons.find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name) ?? null
}

export function btn(name: string, scope?: HTMLElement): HTMLButtonElement {
  const found = findButton(name, scope)
  if (found === null) throw new Error(`No button "${name}"`)
  return found
}

export const pick = async (label: string, option: string) => {
  press(screen.getByLabelText(label))
  press(await seen(option))
}

export const press = (target: string | Element, scope?: HTMLElement) =>
  fireEvent.click(typeof target === "string" ? btn(target, scope) : target)
export const pressId = (id: string) => fireEvent.click(screen.getByTestId(id))
export const type = (target: HTMLElement, value: string) => fireEvent.change(target, { target: { value } })
export const finalizeButton = () => btn("Finalisasi & Preview")
export const absent = (id: string) => expect(screen.queryByTestId(id)).toBeNull()
export const seen = (text: string | RegExp) => screen.findByText(text)
export const gone = (text: string | RegExp) => waitFor(() => expect(screen.queryByText(text)).toBeNull())

export const findDialog = () => document.querySelector<HTMLElement>("[role=dialog],[role=alertdialog]")

export const dialog = () =>
  waitFor(() => {
    const found = findDialog()
    if (found === null) throw new Error("No dialog")
    return found
  })

/** Text inputs of the open dialog, in order. */
export const inputs = (scope: HTMLElement) =>
  Array.from(scope.querySelectorAll<HTMLInputElement>("textarea,input:not([type])"))

export async function openEditor(mode: Mode, n = 1) {
  press(mode === "fast" ? `Edit cepat soal ${n}` : "Edit")
  return dialog()
}

export async function saveText(text: string, scope: HTMLElement) {
  type(within(scope).getByLabelText("Teks soal"), text)
  press("Simpan perubahan", scope)
}

export async function confirmReplace(trigger: string | Element = screen.getByTestId("replace-question-1")) {
  press(trigger)
  press(await screen.findByTestId("regenerate-confirm"))
}
