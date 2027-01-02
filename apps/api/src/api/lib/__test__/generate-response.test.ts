import { expect, it } from "vitest"
import { adjustGenerateResponseStatus } from "../generate-response"

it.each([
  [{ examId: "exam-1", jobId: "job-1" }, 202],
  [{ id: "exam-1", questions: [] }, 201]
])("answers generate body %j with %i", async (body, status) => {
  const request = new Request("http://localhost/api/ai/generate", { method: "POST" })
  const adjusted = await adjustGenerateResponseStatus(request, Response.json(body, { status: 201 }))
  expect(adjusted.status).toBe(status)
  expect(await adjusted.json()).toEqual(body)
})
