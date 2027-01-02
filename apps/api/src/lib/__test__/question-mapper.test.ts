import { expect, it } from "vitest"
import { mapQuestionRow, questionToRow, rowToQuestion } from "../question-mapper"

const base = {
  id: "q_1",
  examId: "e_1",
  number: 1,
  text: "Apa ibukota?",
  topic: "Geografi",
  difficulty: "mudah",
  status: "accepted" as const,
  validationStatus: null,
  validationReason: null,
  createdAt: "2024-01-01T00:00:00Z"
}
const options = { a: "Jakarta", b: "Bandung", c: "Surabaya", d: "Medan" }
const statements = [{ text: "p1", answer: true }, { text: "p2", answer: false }, { text: "p3", answer: true }]
const single = {
  type: "mcq_single",
  optionA: options.a,
  optionB: options.b,
  optionC: options.c,
  optionD: options.d,
  correctAnswer: "a",
  payload: null
}
const typed = (type: string, payload: object) => ({
  type,
  optionA: null,
  optionB: null,
  optionC: null,
  optionD: null,
  correctAnswer: null,
  payload
})
const extras = {
  sourcePage: 4,
  figure: { type: "circle", radius: 7, label: "r = 7 cm" },
  image: {
    source: "svg",
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`
  }
}

it.each([
  [single, { options, correct: "a", figure: null }],
  [{ ...single, payload: extras }, { options, correct: "a", ...extras }],
  [typed("mcq_multi", { options, correct: ["a", "c"] }), { options, correct: ["a", "c"] }],
  [typed("true_false", { statements }), { statements }]
])("round-trips a $0.type row", (columns, fields) => {
  const question = rowToQuestion({ ...base, ...columns })
  const expected = { _tag: columns.type, ...fields }
  expect(question).toMatchObject(expected)
  expect(mapQuestionRow({ ...base, ...columns })).toMatchObject({ _tag: "question", question: expected })
  expect(questionToRow(question)).toMatchObject(columns)
})

it.each([
  [{ ...single, correctAnswer: null }, "Kunci pilihan ganda tunggal tidak valid"],
  [{ ...single, correctAnswer: "e" }, "Kunci pilihan ganda tunggal tidak valid"],
  [typed("mcq_multi", { options, correct: [] }), "Kunci pilihan ganda kompleks tidak valid"],
  [typed("mcq_multi", { options, correct: ["a"] }), "Kunci pilihan ganda kompleks tidak valid"],
  [typed("true_false", {}), "Kunci benar/salah tidak valid"],
  [{ ...single, type: "essay" }, "Jenis soal tidak dikenal"]
])("flags an unusable key instead of guessing (%#)", (columns, reason) => {
  expect(mapQuestionRow({ ...base, ...columns })).toEqual({
    _tag: "invalid",
    invalid: { id: "q_1", number: 1, reason }
  })
})
