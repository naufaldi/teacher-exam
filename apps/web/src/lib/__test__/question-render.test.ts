import { brandExamId, brandQuestionId, type Question } from "@teacher-exam/shared"
import { describe, expect, test } from "vitest"
import { questionCorrectLabel } from "../question-render"

const baseFields = {
  id: brandQuestionId("q_1"),
  examId: brandExamId("exam_1"),
  number: 1,
  text: "Sample question text" as const,
  topic: null,
  difficulty: null,
  status: "pending" as const,
  validationStatus: null,
  validationReason: null,
  createdAt: "2024-01-01T00:00:00.000Z"
}

const mcqSingleQ: Question = {
  _tag: "mcq_single",
  ...baseFields,
  options: {
    a: "Option A" as const,
    b: "Option B" as const,
    c: "Option C" as const,
    d: "Option D" as const
  },
  correct: "b"
}

const mcqMultiQ: Question = {
  _tag: "mcq_multi",
  ...baseFields,
  options: {
    a: "Option A" as const,
    b: "Option B" as const,
    c: "Option C" as const,
    d: "Option D" as const
  },
  correct: ["a", "c"]
}

const trueFalseQ: Question = {
  _tag: "true_false",
  ...baseFields,
  statements: [
    { text: "Statement 1" as const, answer: true },
    { text: "Statement 2" as const, answer: false },
    { text: "Statement 3" as const, answer: true }
  ]
}

describe("questionCorrectLabel", () => {
  test("mcq_single: returns uppercased correct letter", () => {
    expect(questionCorrectLabel(mcqSingleQ)).toBe("B")
  })

  test("mcq_multi: returns uppercased correct letters joined by \", \"", () => {
    expect(questionCorrectLabel(mcqMultiQ)).toBe("A, C")
  })

  test("true_false: returns B/S labels for each statement answer", () => {
    expect(questionCorrectLabel(trueFalseQ)).toBe("B, S, B")
  })
})
