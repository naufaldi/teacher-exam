import { db } from "@teacher-exam/db"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import { makeChain } from "../helpers.js"
import { buildTestApp, makeExamRow } from "./exams-setup.js"

describe("POST /api/exams/:id/unshare", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns 404 when the exam is missing or unowned", async () => {
    ;(db.select as Mock).mockReturnValue(makeChain([]))
    const app = buildTestApp()
    const res = await app.request("/api/exams/no-exam/unshare", { method: "POST" })
    expect(res.status).toBe(404)
  })

  it("clears the public share slug so the old link stops working", async () => {
    const examRow = makeExamRow({
      isPublic: true,
      publicShareSlug: "share-abc123",
      publishedAt: new Date("2026-05-08T09:00:00.000Z"),
      status: "final"
    })
    ;(db.select as Mock).mockReturnValue(makeChain([examRow]))

    let capturedUpdate: Record<string, unknown> | undefined
    ;(db.update as Mock).mockImplementation(() => {
      const chain = makeChain([]) as ReturnType<typeof makeChain> & { set: Mock }
      const originalSet = chain.set
      chain.set = vi.fn((v: Record<string, unknown>) => {
        capturedUpdate = v
        return originalSet(v)
      }) as unknown as Mock
      return chain
    })

    const app = buildTestApp()
    const res = await app.request("/api/exams/exam-1/unshare", { method: "POST" })
    expect(res.status).toBe(204)
    expect(capturedUpdate?.["publicShareSlug"]).toBeNull()
    expect(capturedUpdate?.["publishedAt"]).toBeNull()
  })
})
