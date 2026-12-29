import { db, exams, examSessions, questions, sessionResults, sessionStudents } from "@teacher-exam/db"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import { makeChain, makeExamRow, makeQuestionRow, selectByTable } from "../helpers.js"
import { buildHttpApiTestApp } from "../http-api-setup.js"

const MINUTE = 60_000

function publicApp() {
  return buildHttpApiTestApp({ authenticated: false })
}

function makeSession(overrides: Record<string, unknown> = {}) {
  const now = Date.now()
  return {
    id: "ses-1",
    examId: "exam-1",
    classId: "cls-1",
    sessionCode: "ABC123",
    opensAt: new Date(now - 60 * MINUTE),
    closesAt: new Date(now + 120 * MINUTE),
    durationMinutes: 30,
    status: "scheduled",
    createdAt: new Date(now - 120 * MINUTE),
    updatedAt: new Date(now - 120 * MINUTE),
    ...overrides
  }
}

function makeStudent(overrides: Record<string, unknown> = {}) {
  return {
    id: "ss-1",
    sessionId: "ses-1",
    studentId: null,
    studentName: "Budi",
    identifier: null,
    token: "tok-budi",
    joinedAt: new Date(Date.now() - 5 * MINUTE),
    submittedAt: null,
    answers: null,
    ...overrides
  }
}

function mockTables(session: ReturnType<typeof makeSession>, students: ReadonlyArray<unknown> = []) {
  const row = { ...session, student: students[0] ?? null }
  ;(db.select as Mock).mockImplementation(
    selectByTable(new Map<unknown, ReadonlyArray<unknown>>([[examSessions, [row]], [sessionStudents, students]]))
  )
}

function post(app: ReturnType<typeof publicApp>, path: string, body: unknown, method = "POST") {
  return app.request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
}

const ANSWERS = { "q-1": { _tag: "mcq_single", answer: "b" } }

describe("session window is enforced by the server", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("rejects a new student after the session closed and stores nothing", async () => {
    mockTables(makeSession({ closesAt: new Date(Date.now() - MINUTE) }))
    const res = await post(publicApp(), "/api/sessions/ABC123/start", { studentName: "Siti" })
    expect(res.status).toBe(403)
    expect(((await res.json()) as Record<string, unknown>)["code"]).toBe("SESSION_CLOSED")
    expect(db.insert).not.toHaveBeenCalled()
  })

  it("rejects a new student before the session opens", async () => {
    mockTables(makeSession({ opensAt: new Date(Date.now() + 10 * MINUTE) }))
    const res = await post(publicApp(), "/api/sessions/ABC123/start", { studentName: "Siti" })
    expect(res.status).toBe(403)
    expect(((await res.json()) as Record<string, unknown>)["code"]).toBe("SESSION_NOT_OPEN")
    expect(db.insert).not.toHaveBeenCalled()
  })

  it("rejects a new student when the teacher closed the session early", async () => {
    mockTables(makeSession({ status: "closed" }))
    const res = await post(publicApp(), "/api/sessions/ABC123/start", { studentName: "Siti" })
    expect(res.status).toBe(403)
    expect(db.insert).not.toHaveBeenCalled()
  })

  it("rejects a submit after the student's own deadline (closed time window still open)", async () => {
    mockTables(makeSession(), [makeStudent({ joinedAt: new Date(Date.now() - 40 * MINUTE) })])
    const res = await post(publicApp(), "/api/sessions/ABC123/submit", { token: "tok-budi", answers: ANSWERS })
    expect(res.status).toBe(403)
    expect(((await res.json()) as Record<string, unknown>)["code"]).toBe("SESSION_CLOSED")
    expect(db.update).not.toHaveBeenCalled()
  })

  it("rejects a submit after the session closes", async () => {
    mockTables(
      makeSession({ closesAt: new Date(Date.now() - 5 * MINUTE), durationMinutes: null }),
      [makeStudent({ joinedAt: new Date(Date.now() - 20 * MINUTE) })]
    )
    const res = await post(publicApp(), "/api/sessions/ABC123/submit", { token: "tok-budi", answers: ANSWERS })
    expect(res.status).toBe(403)
    expect(db.update).not.toHaveBeenCalled()
  })

  it("accepts a submit that lands within the grace period after the deadline", async () => {
    mockTables(makeSession(), [makeStudent({ joinedAt: new Date(Date.now() - 30 * MINUTE - 20_000) })])
    ;(db.update as Mock).mockReturnValue(makeChain([{ id: "ss-1" }]))
    const res = await post(publicApp(), "/api/sessions/ABC123/submit", { token: "tok-budi", answers: ANSWERS })
    expect(res.status).toBe(200)
  })

  it("gives no grace after an explicit teacher close, even inside the student's deadline", async () => {
    mockTables(makeSession({ status: "closed" }), [makeStudent()])
    const app = publicApp()
    const submit = await post(app, "/api/sessions/ABC123/submit", { token: "tok-budi", answers: ANSWERS })
    const save = await post(app, "/api/sessions/ABC123/answers", { token: "tok-budi", answers: ANSWERS }, "PUT")
    expect(submit.status).toBe(403)
    expect(save.status).toBe(403)
    expect(db.update).not.toHaveBeenCalled()
  })

  it("returns 409 when a concurrent submit already marked the attempt submitted", async () => {
    mockTables(makeSession(), [makeStudent()])
    ;(db.update as Mock).mockReturnValue(makeChain([]))
    const res = await post(publicApp(), "/api/sessions/ABC123/submit", { token: "tok-budi", answers: ANSWERS })
    expect(res.status).toBe(409)
  })
})

describe("student attempt recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("resumes the same attempt with saved answers and the original deadline", async () => {
    const joinedAt = new Date("2026-12-27T03:00:00.000Z")
    vi.useFakeTimers({ now: new Date("2026-12-27T03:10:00.000Z"), toFake: ["Date"] })
    try {
      mockTables(
        makeSession({
          opensAt: new Date("2026-12-27T02:00:00.000Z"),
          closesAt: new Date("2026-12-27T05:00:00.000Z")
        }),
        [makeStudent({ joinedAt, answers: ANSWERS })]
      )
      const res = await post(publicApp(), "/api/sessions/ABC123/start", { token: "tok-budi" })
      expect(res.status).toBe(201)
      const body = (await res.json()) as Record<string, unknown>
      expect(body["id"]).toBe("ss-1")
      expect(body["deadlineAt"]).toBe("2026-12-27T03:30:00.000Z")
      expect(body["serverNow"]).toBe("2026-12-27T03:10:00.000Z")
      expect(body["answers"]).toEqual(ANSWERS)
      expect(db.insert).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("lets a submitted student reopen the page after close and see it was submitted", async () => {
    mockTables(
      makeSession({ closesAt: new Date(Date.now() - MINUTE) }),
      [makeStudent({ submittedAt: new Date(Date.now() - 10 * MINUTE) })]
    )
    const res = await post(publicApp(), "/api/sessions/ABC123/start", { token: "tok-budi" })
    expect(res.status).toBe(201)
    const body = (await res.json()) as Record<string, unknown>
    expect(body["submittedAt"]).not.toBeNull()
    expect(db.insert).not.toHaveBeenCalled()
  })

  it("does not create a duplicate attempt for an unknown token without a name", async () => {
    mockTables(makeSession(), [])
    const res = await post(publicApp(), "/api/sessions/ABC123/start", { token: "tok-other-session" })
    expect(res.status).toBe(404)
    expect(db.insert).not.toHaveBeenCalled()
  })

  it("autosaves draft answers for an active attempt", async () => {
    mockTables(makeSession(), [makeStudent()])
    const update = makeChain([{ id: "ss-1" }])
    ;(db.update as Mock).mockReturnValue(update)
    const res = await post(publicApp(), "/api/sessions/ABC123/answers", { token: "tok-budi", answers: ANSWERS }, "PUT")
    expect(res.status).toBe(200)
    expect(update.set).toHaveBeenCalledWith({ answers: ANSWERS })
  })

  it("refuses autosave after the deadline", async () => {
    mockTables(makeSession(), [makeStudent({ joinedAt: new Date(Date.now() - 40 * MINUTE) })])
    const res = await post(publicApp(), "/api/sessions/ABC123/answers", { token: "tok-budi", answers: ANSWERS }, "PUT")
    expect(res.status).toBe(403)
    expect(db.update).not.toHaveBeenCalled()
  })

  it("refuses autosave after submit", async () => {
    mockTables(makeSession(), [makeStudent({ submittedAt: new Date() })])
    const res = await post(publicApp(), "/api/sessions/ABC123/answers", { token: "tok-budi", answers: ANSWERS }, "PUT")
    expect(res.status).toBe(409)
    expect(db.update).not.toHaveBeenCalled()
  })
})

describe("grading runs once per submission", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("does not insert a second result for a student who was already graded", async () => {
    ;(db.select as Mock).mockImplementation(
      selectByTable(
        new Map<unknown, ReadonlyArray<unknown>>([
          [examSessions, [makeSession({ closesAt: new Date(Date.now() - MINUTE) })]],
          [exams, [makeExamRow({ status: "final" })]],
          [questions, [makeQuestionRow({ correctAnswer: "b", status: "accepted" })]],
          [sessionStudents, [makeStudent({ submittedAt: new Date(), answers: ANSWERS })]],
          [sessionResults, [{ id: "res-1", sessionStudentId: "ss-1" }]]
        ])
      )
    )
    const app = buildHttpApiTestApp({ userId: "test-user-id" })
    const res = await app.request("/api/sessions/ses-1/grade", { method: "POST" })
    expect(res.status).toBe(200)
    expect(db.insert).not.toHaveBeenCalled()
  })
})

describe("time-up attempts are graded from the last autosave", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function mockGrading(student: unknown) {
    ;(db.select as Mock).mockImplementation(
      selectByTable(
        new Map<unknown, ReadonlyArray<unknown>>([
          [examSessions, [makeSession()]],
          [exams, [makeExamRow({ status: "final" })]],
          [questions, [makeQuestionRow({ correctAnswer: "b", status: "accepted" })]],
          [sessionStudents, [student]],
          [sessionResults, []]
        ])
      )
    )
  }

  it("grades an expired, unsubmitted attempt that has saved answers", async () => {
    const values = vi.fn(() => makeChain(undefined))
    ;(db.insert as Mock).mockReturnValue({ values })
    mockGrading(makeStudent({ joinedAt: new Date(Date.now() - 40 * MINUTE), answers: ANSWERS }))
    const res = await buildHttpApiTestApp({ userId: "test-user-id" }).request("/api/sessions/ses-1/grade", {
      method: "POST"
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as Record<string, unknown>)["gradedCount"]).toBe(1)
    expect(values).toHaveBeenCalledWith([expect.objectContaining({ sessionStudentId: "ss-1", score: 100 })])
  })

  it("grades an unsubmitted attempt from its last autosave once the teacher closes the session", async () => {
    const values = vi.fn(() => makeChain(undefined))
    ;(db.insert as Mock).mockReturnValue({ values })
    ;(db.select as Mock).mockImplementation(
      selectByTable(
        new Map<unknown, ReadonlyArray<unknown>>([
          [examSessions, [makeSession({ status: "closed" })]],
          [exams, [makeExamRow({ status: "final" })]],
          [questions, [makeQuestionRow({ correctAnswer: "b", status: "accepted" })]],
          [sessionStudents, [makeStudent({ answers: ANSWERS })]],
          [sessionResults, []]
        ])
      )
    )
    const res = await buildHttpApiTestApp({ userId: "test-user-id" }).request("/api/sessions/ses-1/grade", {
      method: "POST"
    })
    expect(res.status).toBe(200)
    expect(values).toHaveBeenCalledWith([expect.objectContaining({ sessionStudentId: "ss-1", score: 100 })])
  })

  it("does not grade an attempt that is still in progress", async () => {
    mockGrading(makeStudent({ answers: ANSWERS }))
    const res = await buildHttpApiTestApp({ userId: "test-user-id" }).request("/api/sessions/ses-1/grade", {
      method: "POST"
    })
    expect(res.status).toBe(200)
    expect(db.insert).not.toHaveBeenCalled()
  })
})

describe("active exam keys stay private", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const sharedExam = makeExamRow({
    status: "final",
    isPublic: true,
    publicShareSlug: "share-abc",
    publishedAt: new Date("2026-12-01T00:00:00.000Z"),
    bankedAt: new Date("2026-12-01T00:00:00.000Z")
  })
  const accepted = makeQuestionRow({ status: "accepted", correctAnswer: "b" })

  function mockShared(activeSessions: ReadonlyArray<unknown>) {
    ;(db.select as Mock).mockImplementation(
      selectByTable(
        new Map<unknown, ReadonlyArray<unknown>>([
          [exams, [sharedExam]],
          [questions, [accepted]],
          [examSessions, activeSessions]
        ])
      )
    )
  }

  it("hides the public share page while a session for the exam is still running", async () => {
    mockShared([makeSession()])
    const res = await publicApp().request("/api/public/exams/share-abc")
    expect(res.status).toBe(404)
    expect(await res.text()).not.toContain("correctAnswer")
  })

  it("serves the public share page again once no session is active", async () => {
    mockShared([])
    const res = await publicApp().request("/api/public/exams/share-abc")
    expect(res.status).toBe(200)
  })

  it("blocks the public kunci export while a session is running", async () => {
    mockShared([makeSession()])
    const res = await publicApp().request("/api/public/exams/share-abc/export?format=pdf&variant=kunci")
    expect(res.status).toBe(404)
  })

  it("blocks another teacher from copying an active exam from the bank", async () => {
    ;(db.select as Mock).mockImplementation(
      selectByTable(
        new Map<unknown, ReadonlyArray<unknown>>([
          [exams, [{ ...sharedExam, userId: "other-teacher" }]],
          [questions, [accepted]],
          [examSessions, [makeSession()]]
        ])
      )
    )
    const app = buildHttpApiTestApp({ userId: "test-user-id" })
    const res = await post(app, "/api/bank/use-sheet", { sourceExamId: "exam-1" })
    expect(res.status).not.toBe(201)
    expect(db.insert).not.toHaveBeenCalled()
  })
})
