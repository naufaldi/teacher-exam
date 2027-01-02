import { expect, it, vi } from "vitest"
import { api } from "../../../lib/api"
import { mockApiResolvedValueOnce, pendingApiOk } from "../../../lib/api-test-utils"
import { makeExamWithQuestions } from "../../../test/fixtures/exam"
import { getLoader, mockExamsGet } from "./setup"

it("requests the profile while the exam is loading", async () => {
  const exam = pendingApiOk({ ...makeExamWithQuestions(["Bab 1"]), status: "final" })
  mockExamsGet.mockReturnValueOnce(exam.promise)
  const me = vi.spyOn(api.me, "get")
  mockApiResolvedValueOnce(me, { school: "SD 1" })

  const loading = getLoader()({ deps: { examId: "exam-1" } })
  expect(me).toHaveBeenCalledTimes(1)
  exam.resolve()
  await loading
  expect(me).toHaveBeenCalledTimes(1)
})
