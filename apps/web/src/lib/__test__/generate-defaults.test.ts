import { beforeEach, expect, it, vi } from "vitest"
import { unwrapApiEither } from "../api/core.js"
import { templatesApi } from "../api/templates.js"
import { readGenerateDefaults, rememberGenerateChoice } from "../generate-defaults.js"

const teacher = { id: "guru-1", gradesTaught: [1, 4], subjectsTaught: ["ipas"] }

beforeEach(() => {
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

it("picks a profile grade in which the subject is taught", () => {
  expect(readGenerateDefaults(teacher)).toEqual({ grade: 4, subject: "ipas" })
})

it("returns nothing without a teacher or profile choices", () => {
  expect(readGenerateDefaults(undefined)).toEqual({})
  expect(readGenerateDefaults({ id: "guru-2", gradesTaught: null, subjectsTaught: ["unknown"] })).toEqual({})
})

it("keeps the earlier subject when the latest sheet used a custom one", () => {
  rememberGenerateChoice(teacher, { grade: 5, subject: "matematika" })
  rememberGenerateChoice(teacher, { grade: 6 })
  expect(readGenerateDefaults(teacher)).toEqual({ grade: 6, subject: "matematika" })
})

it("ignores a corrupt stored choice", () => {
  window.localStorage.setItem("generate:last-choice:guru-1", "{oops")
  expect(readGenerateDefaults(teacher)).toEqual({ grade: 4, subject: "ipas" })
})

it("loads an exam's saved settings from its owner-only endpoint", async () => {
  const config = {
    title: "Lama",
    sourceMode: "default",
    subject: "ipas",
    grade: 4,
    difficulty: "mudah",
    topics: [],
    reviewMode: "fast"
  }
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(config), { status: 200 }))
  vi.stubGlobal("fetch", fetchMock)
  expect(unwrapApiEither(await templatesApi.fromExam("exam-1"))).toEqual(config)
  expect(fetchMock).toHaveBeenCalledWith("/api/exams/exam-1/generate-config", expect.anything())
})
