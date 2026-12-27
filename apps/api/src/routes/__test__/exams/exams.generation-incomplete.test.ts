import { db } from "@teacher-exam/db"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import { makeChain, makeQuestionRow } from "../helpers.js"
import { buildTestApp, makeExamRow } from "./exams-setup.js"

function mockExamWithQuestions(examRow: unknown, questionRows: Array<unknown>) {
  let callCount = 0
  ;(db.select as Mock).mockImplementation(() => {
    callCount++
    if (callCount === 1) return makeChain([examRow])
    return makeChain(questionRows)
  })
}

describe("GET /api/exams/:id generation status", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("tells the owner which questions failed when generation was partial", async () => {
    mockExamWithQuestions(makeExamRow(), [
      makeQuestionRow({ id: "q-1", number: 1 }),
      makeQuestionRow({ id: "q-2", number: 2, payload: { generationFailed: true } }),
      makeQuestionRow({ id: "q-3", number: 3 }),
      makeQuestionRow({ id: "q-4", number: 4, payload: { generationFailed: true } })
    ])

    const res = await buildTestApp().request("/api/exams/exam-1")

    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body["generationIncomplete"]).toBe(true)
    expect(body["failedQuestionNumbers"]).toEqual([2, 4])
  })

  it("reports no generation gap when every question was generated", async () => {
    mockExamWithQuestions(makeExamRow(), [
      makeQuestionRow({ id: "q-1", number: 1 }),
      makeQuestionRow({ id: "q-2", number: 2 })
    ])

    const res = await buildTestApp().request("/api/exams/exam-1")

    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty("generationIncomplete")
    expect(body).not.toHaveProperty("failedQuestionNumbers")
  })
})
