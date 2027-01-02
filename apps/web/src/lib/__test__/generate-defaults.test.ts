import { beforeEach, expect, it } from "vitest"
import { readGenerateDefaults, rememberGenerateChoice } from "../generate-defaults.js"

const teacher = { id: "guru-1", gradesTaught: [1, 4], subjectsTaught: ["ipas"] }

beforeEach(() => window.localStorage.clear())

it("picks a profile grade in which the subject is taught, ignoring a corrupt stored choice", () => {
  window.localStorage.setItem("generate:last-choice:guru-1", "{oops")
  expect(readGenerateDefaults(teacher)).toEqual({ grade: 4, subject: "ipas" })
  expect(readGenerateDefaults(undefined)).toEqual({})
  expect(readGenerateDefaults({ id: "guru-2", gradesTaught: null, subjectsTaught: ["unknown"] })).toEqual({})
})

it("keeps the earlier subject when the latest sheet used a custom one", () => {
  rememberGenerateChoice(teacher, { grade: 5, subject: "matematika" })
  rememberGenerateChoice(teacher, { grade: 6 })
  expect(readGenerateDefaults(teacher)).toEqual({ grade: 6, subject: "matematika" })
})
