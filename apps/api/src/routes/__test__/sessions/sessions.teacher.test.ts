import { classes, db, exams, examSessions, questions, sessionResults, sessionStudents } from "@teacher-exam/db"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import { makeChain, makeExamRow, makeQuestionRow, selectByTable } from "../helpers.js"
import { buildHttpApiTestApp } from "../http-api-setup.js"

const MINUTE = 60_000

function teacherApp(userId = "test-user-id") {
  return buildHttpApiTestApp({ userId })
}

function makeSession(overrides: Record<string, unknown> = {}) {
  const now = Date.now()
  return {
    id: "ses-1",
    examId: "exam-1",
    classId: "cls-1",
    sessionCode: "ABC123",
    opensAt: new Date(now - 10 * MINUTE),
    closesAt: new Date(now + 60 * MINUTE),
    durationMinutes: 30,
    status: "scheduled",
    createdAt: new Date(now - 60 * MINUTE),
    updatedAt: new Date(now - 60 * MINUTE),
    ...overrides
  }
}

function makeStudent(overrides: Record<string, unknown> = {}) {
  return {
    id: "ss-1",
    sessionId: "ses-1",
    studentId: null,
    studentName: "Budi",
    identifier: "07",
    token: "tok-secret-budi",
    joinedAt: new Date(Date.now() - 5 * MINUTE),
    submittedAt: null,
    answers: null,
    ...overrides
  }
}

function makeResult(overrides: Record<string, unknown> = {}) {
  return {
    id: "res-1",
    sessionStudentId: "ss-2",
    sessionId: "ses-1",
    examId: "exam-1",
    studentName: "Siti",
    score: 80,
    correctCount: 4,
    totalCount: 5,
    gradedStatus: "auto",
    answers: [],
    gradedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  }
}

function mockTables(tables: Array<[unknown, ReadonlyArray<unknown>]>) {
  ;(db.select as Mock).mockImplementation(selectByTable(new Map(tables)))
}

function json(res: Response) {
  return res.json() as Promise<Record<string, unknown>>
}

const finalExam = makeExamRow({ status: "final" })
const ownClass = { id: "cls-1", userId: "test-user-id", name: "5A" }

describe("teacher schedules an online exam", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function schedule(body: Record<string, unknown>) {
    return teacherApp().request("/api/exams/exam-1/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classId: "cls-1", durationMinutes: 30, ...body })
    })
  }

  it("rejects a window that closes before it opens and stores nothing", async () => {
    mockTables([[exams, [finalExam]], [classes, [ownClass]]])
    const res = await schedule({ opensAt: "2027-01-10T08:00:00.000Z", closesAt: "2027-01-10T07:00:00.000Z" })
    expect(res.status).toBe(400)
    expect(db.insert).not.toHaveBeenCalled()
  })

  it("rejects an unreadable date and stores nothing", async () => {
    mockTables([[exams, [finalExam]], [classes, [ownClass]]])
    const res = await schedule({ opensAt: "besok pagi", closesAt: "2027-01-10T07:00:00.000Z" })
    expect(res.status).toBe(400)
    expect(db.insert).not.toHaveBeenCalled()
  })

  it("refuses a class that belongs to another teacher", async () => {
    mockTables([[exams, [finalExam]], [classes, [{ ...ownClass, userId: "other-teacher" }]]])
    const res = await schedule({ opensAt: "2027-01-10T07:00:00.000Z", closesAt: "2027-01-10T09:00:00.000Z" })
    expect(res.status).toBe(404)
    expect(db.insert).not.toHaveBeenCalled()
  })
})

describe("teacher lists sessions of an exam", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("shows each session with its derived status and participation counts", async () => {
    const past = makeSession({
      id: "ses-0",
      sessionCode: "OLD001",
      opensAt: new Date(Date.now() - 5 * 24 * 60 * MINUTE),
      closesAt: new Date(Date.now() - 4 * 24 * 60 * MINUTE),
      createdAt: new Date(Date.now() - 6 * 24 * 60 * MINUTE)
    })
    const upcoming = makeSession({
      id: "ses-2",
      sessionCode: "NEW002",
      opensAt: new Date(Date.now() + 60 * MINUTE),
      closesAt: new Date(Date.now() + 120 * MINUTE),
      createdAt: new Date()
    })
    mockTables([
      [exams, [finalExam]],
      [examSessions, [past, makeSession(), upcoming]],
      [classes, [ownClass]],
      [sessionStudents, [
        makeStudent(),
        makeStudent({ id: "ss-2", studentName: "Siti", submittedAt: new Date() })
      ]],
      [sessionResults, [makeResult()]]
    ])

    const res = await teacherApp().request("/api/exams/exam-1/sessions")
    expect(res.status).toBe(200)
    const body = (await res.json()) as Array<Record<string, unknown>>
    expect(body.map((s) => [s["sessionCode"], s["effectiveStatus"]])).toEqual([
      ["NEW002", "scheduled"],
      ["ABC123", "open"],
      ["OLD001", "closed"]
    ])
    const open = body[1]!
    expect(open["className"]).toBe("5A")
    expect(open["joinedCount"]).toBe(2)
    expect(open["submittedCount"]).toBe(1)
    expect(open["gradedCount"]).toBe(1)
  })

  it("hides another teacher's exam sessions", async () => {
    mockTables([[exams, [makeExamRow({ status: "final", userId: "other-teacher" })]], [examSessions, [makeSession()]]])
    const res = await teacherApp().request("/api/exams/exam-1/sessions")
    expect(res.status).toBe(404)
  })
})

describe("teacher monitors a live session", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("lists students with progress and never exposes their tokens", async () => {
    mockTables([
      [examSessions, [makeSession()]],
      [exams, [finalExam]],
      [classes, [ownClass]],
      [questions, [makeQuestionRow({ id: "q-1" }), makeQuestionRow({ id: "q-2", number: 2 })]],
      [sessionStudents, [
        makeStudent({ answers: { "q-1": { _tag: "mcq_single", answer: "a" } } }),
        makeStudent({ id: "ss-2", studentName: "Siti", token: "tok-secret-siti", submittedAt: new Date() }),
        makeStudent({
          id: "ss-3",
          studentName: "Rudi",
          token: "tok-secret-rudi",
          joinedAt: new Date(Date.now() - 40 * MINUTE)
        })
      ]],
      [sessionResults, [makeResult()]]
    ])

    const res = await teacherApp().request("/api/sessions/ses-1/monitor")
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain("tok-secret")
    const body = JSON.parse(text) as Record<string, unknown>
    expect(body["totalQuestions"]).toBe(2)
    const students = body["students"] as Array<Record<string, unknown>>
    expect(students.map((s) => [s["studentName"], s["state"], s["answeredCount"], s["score"]])).toEqual([
      ["Budi", "in_progress", 1, null],
      ["Rudi", "expired", 0, null],
      ["Siti", "submitted", 0, 80]
    ])
  })

  it("refuses another teacher", async () => {
    mockTables([[examSessions, [makeSession()]], [exams, [makeExamRow({ status: "final", userId: "other-teacher" })]]])
    const res = await teacherApp().request("/api/sessions/ses-1/monitor")
    expect(res.status).toBe(404)
  })
})

describe("teacher closes a session early", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("marks the session closed", async () => {
    mockTables([[examSessions, [makeSession()]], [exams, [finalExam]], [classes, [ownClass]]])
    const set = vi.fn(() => ({ where: vi.fn(() => makeChain(undefined)) }))
    ;(db.update as Mock).mockImplementation(() => ({ set }))
    const res = await teacherApp().request("/api/sessions/ses-1/close", { method: "POST" })
    expect(res.status).toBe(200)
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: "closed" }))
    expect((await json(res))["effectiveStatus"]).toBe("closed")
  })

  it("refuses another teacher and changes nothing", async () => {
    mockTables([[examSessions, [makeSession()]], [exams, [makeExamRow({ status: "final", userId: "other-teacher" })]]])
    const res = await teacherApp().request("/api/sessions/ses-1/close", { method: "POST" })
    expect(res.status).toBe(404)
    expect(db.update).not.toHaveBeenCalled()
  })
})

describe("answer keys stay private around a session", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const bankSheet = makeExamRow({
    userId: "owner-teacher",
    status: "final",
    isPublic: true,
    bankedAt: new Date("2026-12-01T00:00:00.000Z")
  })

  it("hides a public bank sheet from other teachers while its session is scheduled", async () => {
    mockTables([
      [exams, [bankSheet]],
      [questions, [makeQuestionRow({ correctAnswer: "c", status: "accepted" })]],
      [examSessions, [
        makeSession({ opensAt: new Date(Date.now() + 60 * MINUTE), closesAt: new Date(Date.now() + 120 * MINUTE) })
      ]]
    ])
    const res = await teacherApp("another-teacher").request("/api/exams/exam-1")
    expect(res.status).toBe(404)
  })

  it("shows the bank sheet again after the session closed", async () => {
    mockTables([
      [exams, [bankSheet]],
      [questions, [makeQuestionRow({ correctAnswer: "c", status: "accepted" })]],
      [examSessions, [makeSession({ status: "closed" })]]
    ])
    const res = await teacherApp("another-teacher").request("/api/exams/exam-1")
    expect(res.status).toBe(200)
  })

  it("keeps questions out of the public session page before it opens", async () => {
    mockTables([
      [examSessions, [makeSession({ opensAt: new Date(Date.now() + 30 * MINUTE) })]],
      [exams, [finalExam]],
      [questions, [makeQuestionRow({ text: "Soal rahasia" })]]
    ])
    const res = await buildHttpApiTestApp({ authenticated: false }).request("/api/sessions/ABC123")
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain("Soal rahasia")
    expect((JSON.parse(text) as Record<string, unknown>)["questions"]).toEqual([])
  })
})

describe("Koreksi reads the latest session of an exam", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns results of the most recently created session", async () => {
    const older = makeSession({ id: "ses-old", createdAt: new Date(Date.now() - 10 * 24 * 60 * MINUTE) })
    const newer = makeSession({ id: "ses-new", createdAt: new Date() })
    mockTables([
      [exams, [finalExam]],
      [examSessions, [older, newer]],
      [sessionResults, [makeResult({ sessionId: "ses-new" })]]
    ])
    const res = await teacherApp().request("/api/exams/exam-1/results")
    expect(res.status).toBe(200)
    expect((await json(res))["sessionId"]).toBe("ses-new")
  })
})

describe("students get a short message for a malformed request", () => {
  it("does not echo the schema when an answer payload is invalid", async () => {
    const res = await buildHttpApiTestApp({ authenticated: false }).request("/api/sessions/ABC123/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "tok-1", answers: { "q-1": { _tag: "mcq_single", answer: "z" } } })
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Data jawaban tidak valid", code: "BAD_REQUEST" })
  })
})

describe("Koreksi skips a newer session that has no grades yet", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("returns the latest session that already has graded results", async () => {
    const graded = makeSession({ id: "ses-graded", createdAt: new Date(Date.now() - 24 * 60 * MINUTE) })
    const upcoming = makeSession({ id: "ses-upcoming", createdAt: new Date() })
    mockTables([
      [exams, [finalExam]],
      [examSessions, [graded, upcoming]],
      [sessionResults, [makeResult({ sessionId: "ses-graded" })]]
    ])
    const res = await teacherApp().request("/api/exams/exam-1/results")
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body["sessionId"]).toBe("ses-graded")
    expect((body["results"] as Array<unknown>).length).toBe(1)
  })
})
