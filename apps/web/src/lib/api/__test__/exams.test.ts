import { afterEach, expect, test, vi } from "vitest"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { unwrapApiEither } from "../../api.js"
import { examsApi } from "../exams.js"

afterEach(() => {
  vi.unstubAllGlobals()
})

test("examsApi.patch saves metadata and asks for a response without questions", async () => {
  const { questions: _questions, ...exam } = makeExamWithQuestions("exam_1")
  const fetchMock = vi.fn(async () => Response.json(exam))
  vi.stubGlobal("fetch", fetchMock)
  const result = unwrapApiEither(await examsApi.patch("exam_1", { schoolName: "SDN 1" }))
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/exams/exam_1?excludeQuestions=true",
    expect.objectContaining({ method: "PATCH", body: JSON.stringify({ schoolName: "SDN 1" }) })
  )
  expect(result.id).toBe("exam_1")
})
