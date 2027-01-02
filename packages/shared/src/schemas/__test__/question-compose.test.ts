import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { CreateQuestionInputSchema, MAX_SHEET_QUESTIONS, ReorderQuestionsInputSchema } from "../question-compose.js"

const options = { a: "Satu", b: "Dua", c: "Tiga", d: "Empat" }
const statements = [
  { text: "Satu", answer: true },
  { text: "Dua", answer: false },
  { text: "Tiga", answer: true }
]
const accepts = (input: unknown) => Either.isRight(Schema.decodeUnknownEither(CreateQuestionInputSchema)(input))

describe("CreateQuestionInputSchema", () => {
  it("accepts each supported question type", () => {
    expect(accepts({ _tag: "mcq_single", text: "Soal", options, correct: "b" })).toBe(true)
    expect(accepts({ _tag: "mcq_multi", text: "Soal", options, correct: ["a", "c"] })).toBe(true)
    expect(accepts({ _tag: "true_false", text: "Soal", statements })).toBe(true)
  })

  it("rejects blank content, invalid keys and unknown types", () => {
    expect(accepts({ _tag: "mcq_single", text: "  ", options, correct: "a" })).toBe(false)
    expect(accepts({ _tag: "mcq_single", text: "Soal", options: { ...options, d: " " }, correct: "a" })).toBe(false)
    expect(accepts({ _tag: "mcq_multi", text: "Soal", options, correct: ["a"] })).toBe(false)
    expect(accepts({ _tag: "true_false", text: "Soal", statements: statements.slice(1) })).toBe(false)
    expect(accepts({ _tag: "essay", text: "Soal" })).toBe(false)
  })
})

describe("ReorderQuestionsInputSchema", () => {
  const reorder = (questionIds: Array<string>) =>
    Either.isRight(Schema.decodeUnknownEither(ReorderQuestionsInputSchema)({ questionIds }))

  it("accepts a non-empty list of unique ids", () => {
    expect(MAX_SHEET_QUESTIONS).toBe(50)
    expect(reorder(["q2", "q1"])).toBe(true)
    expect(reorder([])).toBe(false)
    expect(reorder(["q1", "q1"])).toBe(false)
  })
})
