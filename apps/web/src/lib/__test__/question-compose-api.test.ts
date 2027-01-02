import { brandQuestionId } from "@teacher-exam/shared"
import { Either } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { makeExamWithQuestions } from "../../test/fixtures/exam.js"
import { questionComposeApi } from "../api/question-compose.js"

const mockFetch = vi.fn()
const sheet = makeExamWithQuestions("e1", { questionCount: 2 })

beforeEach(() => {
  globalThis.fetch = mockFetch
  mockFetch.mockReset()
  mockFetch.mockResolvedValue(new Response(JSON.stringify(sheet), { status: 200 }))
})

describe("questionComposeApi", () => {
  it("adds a question to the sheet", async () => {
    const body = {
      _tag: "mcq_single" as const,
      text: "Soal",
      options: { a: "1", b: "2", c: "3", d: "4" },
      correct: "a" as const
    }
    expect(Either.isRight(await questionComposeApi.add("e1", body))).toBe(true)
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/exams/e1/questions",
      expect.objectContaining({ method: "POST", body: JSON.stringify(body) })
    )
  })

  it("removes a question", async () => {
    expect(Either.isRight(await questionComposeApi.remove("q-1"))).toBe(true)
    expect(mockFetch).toHaveBeenCalledWith("/api/questions/q-1", expect.objectContaining({ method: "DELETE" }))
  })

  it("sends the new order", async () => {
    const ids = [brandQuestionId("q-2"), brandQuestionId("q-1")]
    expect(Either.isRight(await questionComposeApi.reorder("e1", ids))).toBe(true)
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/exams/e1/questions/order",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ questionIds: ids }) })
    )
  })
})
