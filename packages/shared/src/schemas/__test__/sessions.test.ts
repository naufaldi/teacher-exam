import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  CreateSessionInputSchema,
  ExamSessionSchema,
  SessionAttemptSchema,
  SessionDetailResponseSchema,
  StartSessionInputSchema,
  SubmitSessionInputSchema
} from "../sessions.js"

const OPEN = "2024-01-01T08:00:00.000Z"
const CLOSE = "2024-01-01T10:00:00.000Z"
const window = { opensAt: OPEN, closesAt: CLOSE, durationMinutes: 60 }
const session = {
  ...window,
  id: "ses-1",
  examId: "exam-1",
  classId: "cls-1",
  sessionCode: "ABC123",
  status: "open",
  createdAt: OPEN,
  updatedAt: OPEN
}
const answers = {
  "q-1": { _tag: "mcq_single", answer: "a" },
  "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
  "q-3": { _tag: "true_false", answers: [null, false, true] }
}
const attempt = {
  id: "ss-1",
  sessionId: "ses-1",
  studentId: null,
  studentName: "Budi",
  identifier: null,
  token: "tok-abc",
  joinedAt: OPEN,
  submittedAt: null,
  deadlineAt: CLOSE,
  serverNow: OPEN,
  answers
}
const create = { ...window, classId: "cls-1" }
const submit = (answer: unknown) => ({ token: "tok-abc", answers: { "q-1": answer } })

describe("sessions schemas", () => {
  it.each<[string, Schema.Schema.AnyNoContext, unknown]>([
    ["a session", ExamSessionSchema, session],
    ["a new session", CreateSessionInputSchema, create],
    ["a join by name", StartSessionInputSchema, { studentName: "Budi", identifier: "NIS-001" }],
    ["a join by token", StartSessionInputSchema, { token: "tok-existing" }],
    ["partly answered true/false", SubmitSessionInputSchema, { token: "tok-abc", answers }],
    ["a resumed attempt", SessionAttemptSchema, attempt]
  ])("keeps every field of %s", (_label, schema, input) => {
    expect(Schema.decodeUnknownSync(schema)(input)).toEqual(input)
  })

  it.each<[string, Schema.Schema.AnyNoContext, unknown]>([
    ["an unknown status", ExamSessionSchema, { ...session, status: "paused" }],
    ["a negative duration", CreateSessionInputSchema, { ...create, durationMinutes: -5 }],
    ["a join without token or name", StartSessionInputSchema, { identifier: "NIS-001" }],
    ["an empty multi answer", SubmitSessionInputSchema, submit({ _tag: "mcq_multi", answers: [] })],
    ["an empty true/false answer", SubmitSessionInputSchema, submit({ _tag: "true_false", answers: [] })]
  ])("rejects %s", (_label, schema, input) => {
    expect(Either.isLeft(Schema.decodeUnknownEither(schema)(input))).toBe(true)
  })

  it("strips answer keys from the public session detail", () => {
    const options = { a: "3", b: "4", c: "5", d: "6" }
    const single = { id: "q-1", number: 1, _tag: "mcq_single", text: "2 + 2?", options }
    const multi = { id: "q-2", number: 2, _tag: "mcq_multi", text: "Genap?", options }
    const trueFalse = { id: "q-3", number: 3, _tag: "true_false", text: "Benar?", statements: [{ text: "Air basah" }] }
    const detail = { ...window, sessionCode: "ABC123", title: "Latihan", subject: "ipas", grade: 5, status: "open" }
    const decoded = Schema.decodeUnknownSync(SessionDetailResponseSchema)({
      ...detail,
      questions: [
        { ...single, correct: "b" },
        { ...multi, correct: ["b", "d"] },
        { ...trueFalse, statements: [{ text: "Air basah", answer: true }] }
      ]
    })
    expect(decoded).toEqual({ ...detail, questions: [single, multi, trueFalse] })
  })
})
