import { db, exams, examSessions, questions } from "@teacher-exam/db"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import { makeExamRow, makeQuestionRow, selectByTable } from "./helpers"
import { buildHttpApiTestApp } from "./http-api-setup"

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((col, val) => ({ op: "eq", col, val })),
  and: vi.fn((...args) => ({ op: "and", args })),
  sql: vi.fn((strings: TemplateStringsArray, ...values: Array<unknown>) => ({ op: "sql", strings, values }))
}))

function publishedExamMocks() {
  const examRow = makeExamRow({
    isPublic: true,
    publicShareSlug: "share-abc123",
    publishedAt: new Date("2026-05-08T09:00:00.000Z"),
    status: "final"
  })
  ;(db.select as Mock).mockImplementation(
    selectByTable(
      new Map<unknown, ReadonlyArray<unknown>>([
        [exams, [examRow]],
        [questions, [makeQuestionRow({ examId: "exam-1", status: "accepted", number: 1 })]],
        [examSessions, []]
      ])
    )
  )
}

describe("public exam and export IP rate limits", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns 429 on GET /api/public/exams/:slug after the IP window is exhausted", async () => {
    publishedExamMocks()
    const app = buildHttpApiTestApp({
      authenticated: false,
      publicBankRateLimit: { windows: [{ windowMs: 60_000, max: 1 }] }
    })

    const first = await app.request("/api/public/exams/share-abc123")
    const second = await app.request("/api/public/exams/share-abc123")

    expect(first.status).toBe(200)
    expect(second.status).toBe(429)
    const body = (await second.json()) as { code: string }
    expect(body.code).toBe("RATE_LIMITED")
  })

  it("returns 429 on GET /api/public/exams/:slug/export after the IP window is exhausted", async () => {
    publishedExamMocks()
    const app = buildHttpApiTestApp({
      authenticated: false,
      publicBankRateLimit: { windows: [{ windowMs: 60_000, max: 1 }] },
      exportServiceLayer: undefined
    })

    const first = await app.request("/api/public/exams/share-abc123/export?format=docx&variant=soal")
    const second = await app.request("/api/public/exams/share-abc123/export?format=docx&variant=soal")

    expect(first.status).not.toBe(429)
    expect(second.status).toBe(429)
  })
})
