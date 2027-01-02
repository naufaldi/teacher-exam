import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { ClassAnalyticsResponseSchema, ExamAnalyticsResponseSchema } from "../analytics.js"

const question = { questionId: "q-1", number: 1, type: "mcq_single", correctRate: 75, answeredCount: 10 }
const exam = {
  examId: "exam-1",
  examTitle: "Latihan IPAS",
  sessionCount: 2,
  participantCount: 10,
  averageScore: 78,
  completionRate: 90,
  scoreDistribution: [{ range: "0-59", count: 1 }, { range: "60-100", count: 9 }],
  perQuestion: [question]
}
const classroom = { classId: "cls-1", className: "Kelas 5A", examCount: 3, participantCount: 25, averageScore: 72 }

describe("analytics schemas", () => {
  it("keeps every field of exam and class analytics", () => {
    expect(Schema.decodeUnknownSync(ExamAnalyticsResponseSchema)(exam)).toEqual(exam)
    expect(Schema.decodeUnknownSync(ClassAnalyticsResponseSchema)(classroom)).toEqual(classroom)
  })

  it.each<[string, Schema.Schema.AnyNoContext, unknown]>([
    ["a completion rate above 100", ExamAnalyticsResponseSchema, { ...exam, completionRate: 150 }],
    ["a correct rate above 100", ExamAnalyticsResponseSchema, {
      ...exam,
      perQuestion: [{ ...question, correctRate: 150 }]
    }],
    ["a negative band count", ExamAnalyticsResponseSchema, {
      ...exam,
      scoreDistribution: [{ range: "0-59", count: -1 }]
    }],
    ["a negative exam count", ClassAnalyticsResponseSchema, { ...classroom, examCount: -1 }]
  ])("rejects %s", (_label, schema, input) => {
    expect(Either.isLeft(Schema.decodeUnknownEither(schema)(input))).toBe(true)
  })
})
