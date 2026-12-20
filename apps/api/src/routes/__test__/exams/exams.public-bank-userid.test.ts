import { db } from "@teacher-exam/db"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import { makeChain, makeQuestionRow } from "../helpers.js"
import { buildTestApp, makeExamRow } from "./exams-setup.js"

describe("GET /api/exams/:id public bank sheet", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("omits the owner userId when another teacher reads a public bank sheet", async () => {
    const examRow = makeExamRow({
      userId: "owner-teacher-id",
      isPublic: true,
      status: "final",
      bankedAt: new Date("2026-05-08T09:00:00.000Z")
    })
    const questionRow = makeQuestionRow()

    let callCount = 0
    ;(db.select as Mock).mockImplementation(() => {
      callCount++
      if (callCount === 1) return makeChain([examRow])
      return makeChain([questionRow])
    })

    const app = buildTestApp()
    const res = await app.request("/api/exams/exam-1")
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body["id"]).toBe("exam-1")
    expect(body).not.toHaveProperty("userId")
  })
})
