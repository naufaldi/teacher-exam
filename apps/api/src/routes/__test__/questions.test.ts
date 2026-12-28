import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"

import { db } from "@teacher-exam/db"
import { makeChain, makeQuestionRow } from "./helpers"
import { buildHttpApiTestApp } from "./http-api-setup"

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((col, val) => ({ op: "eq", col, val })),
  and: vi.fn((...args) => ({ op: "and", args })),
  sql: vi.fn((strings: TemplateStringsArray, ...values: Array<unknown>) => ({ op: "sql", strings, values }))
}))

function buildTestApp() {
  return buildHttpApiTestApp({ userId: "test-user-id" })
}

describe("PATCH /api/questions/:id", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns 400 on invalid JSON", async () => {
    const app = buildTestApp()
    const res = await app.request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: "not-json"
    })
    expect(res.status).toBe(400)
  })

  it("returns 422 on invalid body (bad status value)", async () => {
    const app = buildTestApp()
    const res = await app.request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "bogus-value" })
    })
    expect(res.status).toBe(422)
  })

  it("returns 422 when body has no recognized fields", async () => {
    const app = buildTestApp()
    const res = await app.request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    })
    expect(res.status).toBe(422)
  })

  it("returns 404 when question not found or belongs to another user", async () => {
    ;(db.select as Mock).mockReturnValue(makeChain([])) // ownership JOIN returns nothing
    const app = buildTestApp()
    const res = await app.request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "accepted" })
    })
    expect(res.status).toBe(404)
  })

  it("returns 200 with updated question on success", async () => {
    const questionRow = makeQuestionRow({ status: "accepted", examId: "exam-1" })

    let selectCount = 0
    ;(db.select as Mock).mockImplementation(() => {
      selectCount++
      if (selectCount === 1) return makeChain([{ questionId: "q-1", examUserId: "test-user-id" }]) // ownership
      return makeChain([questionRow]) // re-fetch after update
    })

    const updateChain = makeChain([questionRow])
    ;(db.update as Mock).mockReturnValue(updateChain)

    const app = buildTestApp()
    const res = await app.request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "accepted" })
    })
    expect(res.status).toBe(200)
    const body = await res.json() as Record<string, unknown>
    expect(body["id"]).toBe("q-1")
    expect(body["status"]).toBe("accepted")
  })

  it("bumps parent exam updatedAt when question is patched", async () => {
    const questionRow = makeQuestionRow({ status: "accepted", examId: "exam-1" })

    let selectCount = 0
    ;(db.select as Mock).mockImplementation(() => {
      selectCount++
      if (selectCount === 1) return makeChain([{ questionId: "q-1", examUserId: "test-user-id" }])
      return makeChain([questionRow])
    })

    const capturedUpdates: Array<Record<string, unknown>> = []
    ;(db.update as Mock).mockImplementation(() => {
      const chain = makeChain([questionRow]) as ReturnType<typeof makeChain> & { set: Mock }
      const originalSet = chain.set
      chain.set = vi.fn((value: Record<string, unknown>) => {
        capturedUpdates.push(value)
        return originalSet(value)
      }) as unknown as Mock
      return chain
    })

    const app = buildTestApp()
    const res = await app.request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "accepted" })
    })
    expect(res.status).toBe(200)
    expect(capturedUpdates.some((update) => update["updatedAt"] instanceof Date)).toBe(true)
    expect(capturedUpdates.some((update) => update["status"] === "accepted")).toBe(true)
  })
})

describe("PATCH /api/questions/:id on a question that failed to generate", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function captureQuestionUpdates(existing: ReturnType<typeof makeQuestionRow>) {
    let selectCount = 0
    ;(db.select as Mock).mockImplementation(() => {
      selectCount++
      if (selectCount === 1) return makeChain([{ questionId: "q-1", examUserId: "test-user-id" }])
      return makeChain([existing])
    })
    const captured: Array<Record<string, unknown>> = []
    ;(db.update as Mock).mockImplementation(() => {
      const chain = makeChain([existing]) as ReturnType<typeof makeChain> & { set: Mock }
      const originalSet = chain.set
      chain.set = vi.fn((value: Record<string, unknown>) => {
        captured.push(value)
        return originalSet(value)
      }) as unknown as Mock
      return chain
    })
    return captured
  }

  const placeholder = makeQuestionRow({
    examId: "exam-1",
    text: "Soal belum berhasil dibuat — gunakan Regenerate untuk membuat ulang.",
    optionA: "—",
    optionB: "—",
    optionC: "—",
    optionD: "—",
    payload: { generationFailed: true }
  })

  it("clears the failed-generation mark once the teacher writes the question by hand", async () => {
    const captured = captureQuestionUpdates(placeholder)

    const res = await buildTestApp().request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "Ibu kota Indonesia adalah ...",
        options: { a: "Jakarta", b: "Bandung", c: "Surabaya", d: "Medan" },
        correct: "a"
      })
    })

    expect(res.status).toBe(200)
    const questionUpdate = captured.find((update) => "payload" in update)
    expect(questionUpdate?.["text"]).toBe("Ibu kota Indonesia adalah ...")
    expect(JSON.stringify(questionUpdate?.["payload"] ?? null)).not.toContain("generationFailed")
  })

  it("keeps the mark when only the status changes", async () => {
    const captured = captureQuestionUpdates(placeholder)

    const res = await buildTestApp().request("/api/questions/q-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "accepted" })
    })

    expect(res.status).toBe(200)
    const questionUpdate = captured.find((update) => "payload" in update)
    expect(JSON.stringify(questionUpdate?.["payload"] ?? null)).toContain("generationFailed")
  })
})
