import { afterEach, beforeEach, expect, vi } from "vitest"
import type { TestApp, TestResponse } from "../../__test__/sqlite-test-app"

export const MINUTE = 60_000
export const NOW = Date.parse("2027-01-10T08:00:00.000Z")
export const at = (minutes: number) => new Date(NOW + minutes * MINUTE)
export const iso = (minutes: number) => at(minutes).toISOString()

/** Freezes the clock at `NOW` for every test in the calling file. */
export function useFrozenClock() {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
}

export const single = (answer: string) => ({ _tag: "mcq_single", answer })
export const multi = (...answers: Array<string>) => ({ _tag: "mcq_multi", answers })
export const trueFalse = (...answers: Array<boolean | null>) => ({ _tag: "true_false", answers })
export const options = { a: "3", b: "4", c: "5", d: "6" }

/** Seeds one question of each type: `one` (b), `many` (a, c) and `tf` (true, false, true). */
export function seedQuestions(app: TestApp, examId: string) {
  app.seed.question({
    id: "tf",
    examId,
    number: 3,
    type: "true_false",
    payload: { statements: [true, false, true].map((answer, i) => ({ text: `S${i}`, answer })) }
  })
  app.seed.question({ id: "one", examId, number: 1 })
  app.seed.question({ id: "many", examId, number: 2, type: "mcq_multi", payload: { options, correct: ["a", "c"] } })
}

export const graded = (questionId: string, number: number, isCorrect: boolean, type = "mcq_single") => ({
  questionId,
  number,
  type,
  isCorrect
})

/** Seeds a session with a graded and an ungraded attempt on an exam owned by `other`. */
export function seedForeignSession(app: TestApp, classId = app.seed.class({ userId: "other" }).id) {
  const examId = app.seed.exam({ userId: "other", status: "final", title: "Rahasia" }).id
  const session = app.seed.session({ examId, classId })
  app.seed.attempt({ sessionId: session.id, submittedAt: new Date(), answers: {} })
  const result = app.seed.result({ sessionId: session.id, examId, score: 10 })
  return { examId, classId, sessionId: session.id, resultId: result.id }
}

/** Every stored row that the delivery endpoints can read or change. */
export const snapshot = (app: TestApp) =>
  ["exams", "classes", "exam_sessions", "session_students", "session_results"].map((table) =>
    app.rows(`SELECT * FROM ${table} ORDER BY id`)
  )

export const fail = (status: number, body: Record<string, unknown>) => ({ status, body })
export const missing = (error: string) => fail(404, { _tag: "ApiNotFound", error, code: "NOT_FOUND" })
export const forbidden = (message: string) => fail(403, { _tag: "ApiForbidden", error: "Forbidden", message })
export const badRequest = (error: string) => fail(400, { _tag: "ApiBadRequest", error, code: "BAD_REQUEST" })
export const dbError = (error: unknown) => fail(500, { _tag: "ApiDatabaseError", error, code: "DATABASE_ERROR" })

/** Asserts the exact status and body of a response. */
export async function expectReply(response: Promise<TestResponse>, expected: { status: number; body: unknown }) {
  const { body, status } = await response
  expect({ status, body }).toEqual(expected)
}
