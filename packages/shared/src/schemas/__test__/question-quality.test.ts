import { Either, Schema } from "effect"
import { expect, it } from "vitest"
import { GenerateExamInputSchema, RegenerateQuestionInputSchema } from "../api.js"
import { GeneratedQuestionSchema, QuestionSchema } from "../entities.js"

const question = {
  _tag: "mcq_single",
  id: "q_1",
  examId: "e_1",
  number: 1,
  text: "Apa ibukota Indonesia?",
  topic: "Geografi",
  difficulty: "mudah",
  status: "pending",
  validationStatus: "needs_review",
  validationReason: "Pilihan jawaban kembar.",
  createdAt: "2024-01-01",
  options: { a: "Jakarta", b: "Jakarta", c: "Surabaya", d: "Medan" },
  correct: "a"
}

const generated = {
  _tag: "mcq_single",
  number: 1,
  text: "Apa ibukota Indonesia?",
  topic: "Geografi",
  difficulty: "mudah",
  option_a: "Jakarta",
  option_b: "Bandung",
  option_c: "Surabaya",
  option_d: "Medan",
  correct_answer: "a"
}

it("keeps cognitive level, intended type and quality findings on a question", () => {
  const extra = {
    cognitiveLevel: "C2",
    intendedType: "true_false",
    qualityFindings: [{ code: "duplicate_options", message: "Pilihan jawaban kembar." }]
  }
  expect(Schema.decodeUnknownSync(QuestionSchema)({ ...question, ...extra })).toMatchObject(extra)
})

it("limits generated difficulty to the three known levels", () => {
  const decode = Schema.decodeUnknownEither(GeneratedQuestionSchema)
  expect(Either.isRight(decode(generated))).toBe(true)
  expect(Either.isLeft(decode({ ...generated, difficulty: "campuran" }))).toBe(true)
})

it("accepts a replacement type and bounds the hint", () => {
  const decode = Schema.decodeUnknownEither(RegenerateQuestionInputSchema)
  expect(Schema.decodeUnknownSync(RegenerateQuestionInputSchema)({ type: "mcq_multi" })).toEqual({ type: "mcq_multi" })
  expect(Either.isLeft(decode({ hint: "x".repeat(1001) }))).toBe(true)
})

it("accepts an answer-key check mode on generate", () => {
  const input = { grade: 5, difficulty: "mudah", topics: ["A"], reviewMode: "fast", answerKeyCheck: "sampled" }
  expect(Schema.decodeUnknownSync(GenerateExamInputSchema)(input)).toMatchObject({ answerKeyCheck: "sampled" })
})
