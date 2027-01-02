import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  GradeResultInputSchema,
  ResultsStatsSchema,
  SessionResultSchema,
  SessionResultsResponseSchema
} from "../results.js"

const NOW = "2024-01-01T10:05:00.000Z"
const grade = {
  score: 80,
  correctCount: 8,
  answers: [{ questionId: "q-1", number: 1, type: "mcq_single", isCorrect: true }]
}
const result = {
  ...grade,
  id: "res-1",
  sessionId: "ses-1",
  sessionStudentId: "ss-1",
  studentName: "Budi",
  examId: "exam-1",
  totalCount: 10,
  gradedStatus: "auto",
  gradedAt: NOW,
  createdAt: NOW,
  updatedAt: NOW
}
const stats = {
  participantCount: 1,
  averageScore: 80,
  highestScore: 80,
  lowestScore: 80,
  passingCount: 1,
  passingThreshold: 70
}

describe("results schemas", () => {
  it("keeps every field of a results page and a manual override", () => {
    const page = { sessionId: "ses-1", examId: "exam-1", examTitle: "Latihan IPAS", results: [result], stats }
    expect(Schema.decodeUnknownSync(SessionResultsResponseSchema)(page)).toEqual(page)
    expect(Schema.decodeUnknownSync(GradeResultInputSchema)(grade)).toEqual(grade)
  })

  it.each<[string, Schema.Schema.AnyNoContext, unknown]>([
    ["an unknown graded status", SessionResultSchema, { ...result, gradedStatus: "magic" }],
    ["a stored score above 100", SessionResultSchema, { ...result, score: 150 }],
    ["a negative override", GradeResultInputSchema, { ...grade, score: -5 }],
    ["an average above 100", ResultsStatsSchema, { ...stats, averageScore: 101 }]
  ])("rejects %s", (_label, schema, input) => {
    expect(Either.isLeft(Schema.decodeUnknownEither(schema)(input))).toBe(true)
  })
})
