import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { ExamListItemSchema, ExamSchema, ExamWithQuestionsSchema } from "../entities.js"

const LIST_ITEM = {
  id: "exam-1",
  userId: "user-1",
  title: "Test Exam",
  subject: "bahasa_indonesia",
  subjectLabel: null,
  grade: 6,
  difficulty: "campuran",
  topics: ["Puisi"],
  reviewMode: "fast",
  status: "final",
  schoolName: null,
  academicYear: null,
  semester: null,
  examType: "formatif",
  examDate: null,
  durationMinutes: null,
  instructions: null,
  classContext: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
} as const

describe("exam list item", () => {
  it("drops discussionMd when encoding a list item", () => {
    const exam = Schema.decodeUnknownSync(ExamSchema)({ ...LIST_ITEM, discussionMd: "Pembahasan" })
    expect(Schema.encodeSync(ExamListItemSchema)(exam)).not.toHaveProperty("discussionMd")
  })

  it("decodes a summary without discussionMd but still requires it on the detail", () => {
    expect(Either.isRight(Schema.decodeUnknownEither(ExamSchema)(LIST_ITEM))).toBe(true)
    expect(Either.isLeft(Schema.decodeUnknownEither(ExamWithQuestionsSchema)({ ...LIST_ITEM, questions: [] })))
      .toBe(true)
  })
})
