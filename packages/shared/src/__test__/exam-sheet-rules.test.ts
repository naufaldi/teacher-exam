import { expect, test } from "vitest"
import {
  DEFAULT_COMPOSITION,
  DEFAULT_TOTAL_SOAL,
  kopLabelFor,
  pointsPerQuestion,
  questionCorrectLabel,
  totalPoints
} from "../exam-sheet-rules.js"
import type { Question } from "../schemas/entities.js"
import type { ExamType } from "../schemas/primitives.js"

test.each([[20, "5"], [25, "4"], [50, "2"], [30, "100/30"], [40, "100/40"], [0, "0"]])(
  "splits 100 points over %i questions as %s",
  (total, expected) => expect(pointsPerQuestion(total)).toBe(expected)
)

test("an empty sheet has no points", () => {
  expect([totalPoints(0), totalPoints(3)]).toEqual([0, 100])
})

test.each([
  [{ _tag: "mcq_single", correct: "b" }, "B"],
  [{ _tag: "mcq_multi", correct: ["a", "c"] }, "A, C"],
  [{ _tag: "true_false", statements: [{ answer: true }, { answer: false }, { answer: true }] }, "B, S, B"]
])("prints the answer key %#", (question, expected) => {
  expect(questionCorrectLabel(question as unknown as Question)).toBe(expected)
})

test("labels known and unknown exam types", () => {
  expect(kopLabelFor("sts")).toBe("PENILAIAN TENGAH SEMESTER")
  expect(kopLabelFor("lain")).toBe("LAIN")
})

test.each(Object.keys(DEFAULT_TOTAL_SOAL) as Array<ExamType>)("default %s mix fills the sheet", (type) => {
  const { mcqMulti, mcqSingle, trueFalse } = DEFAULT_COMPOSITION[type]
  expect(mcqSingle + mcqMulti + trueFalse).toBe(DEFAULT_TOTAL_SOAL[type])
})
