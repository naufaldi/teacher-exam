import { Either } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { examsApi } from "../exams.js"

const exam = { ...makeExamWithQuestions("exam-1"), discussionMd: "Halo guru" }
const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`

function respond(body: string) {
  const fetchMock = vi.fn(async (_url: string) => new Response(body))
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it("forwards chunks and the finished exam", async () => {
  const fetchMock = respond(event("chunk", { text: "Halo " }) + event("chunk", { text: "guru" }) + event("done", exam))
  const onChunk = vi.fn()
  const onDone = vi.fn()
  const onError = vi.fn()
  const result = await examsApi.streamDiscussion("exam-1", onDone, onError, { onChunk, replace: true })
  expect(Either.isRight(result)).toBe(true)
  expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/exams\/exam-1\/discussion\?replace=true$/)
  expect(onChunk.mock.calls).toEqual([["Halo "], ["guru"]])
  expect(onDone).toHaveBeenCalledWith(exam)
  expect(onError).not.toHaveBeenCalled()
})

it.each([
  ["no result", "{}"],
  ["a cut-off stream", event("chunk", { text: "Hal" })],
  ["an unreadable result", event("done", { error: "x" })]
])("reports an error for %s", async (_label, body) => {
  respond(body)
  const onError = vi.fn()
  const result = await examsApi.streamDiscussion("exam-1", vi.fn(), onError)
  expect(Either.isLeft(result)).toBe(true)
  expect(onError).toHaveBeenCalledTimes(1)
})

it("reports a network failure", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")))
  const onError = vi.fn()
  await examsApi.streamDiscussion("exam-1", vi.fn(), onError)
  expect(onError).toHaveBeenCalledWith("Failed to fetch")
})
