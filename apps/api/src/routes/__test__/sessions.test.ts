import { expect, it, vi } from "vitest"
import { createTestApp, type TestApp } from "../../__test__/sqlite-test-app"
import {
  at,
  badRequest,
  dbError,
  expectReply,
  fail,
  iso,
  MINUTE,
  missing,
  multi,
  NOW,
  options,
  seedForeignSession,
  seedQuestions,
  single,
  snapshot,
  trueFalse,
  useFrozenClock
} from "./delivery-helpers"

const anon = { as: null }
const schedule = { opensAt: iso(-60), closesAt: iso(60), durationMinutes: 30 }
const draft = { one: single("a"), many: multi("a", "c"), tf: trueFalse(true, null, null) }
const final = { one: single("b"), many: multi("c", "a"), tf: trueFalse(true, false, null) }
const unavailable = (error: string, code: string) => fail(403, { _tag: "ApiSessionUnavailable", error, code })
const closed = unavailable("Sesi ujian sudah ditutup", "SESSION_CLOSED")
const notOpen = unavailable("Sesi ujian belum dibuka", "SESSION_NOT_OPEN")
const submitted = fail(409, { _tag: "ApiConflict", error: "Session already submitted" })
const noEnrollment = missing("Enrollment not found")

useFrozenClock()

const start = (app: TestApp, code: string, json: unknown) => app.post(`/sessions/${code}/start`, json, anon)
const save = (app: TestApp, code: string, token: string, answers: unknown = draft) =>
  app.call("PUT", `/sessions/${code}/answers`, { token, answers }, anon)
const submit = (app: TestApp, code: string, token: string, answers: unknown = final) =>
  app.post(`/sessions/${code}/submit`, { token, answers }, anon)
const writes = [save, submit]

/** Makes the next generated session codes follow `codes`, repeating the last one. */
function forceCodes(...codes: Array<string>) {
  const draws = [...codes.join("")].map((ch) => parseInt(ch, 36))
  let next = 0
  return vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((a: any) => {
    if (a instanceof Uint32Array) a[0] = draws[Math.min(next++, draws.length - 1)]!
    return a
  })
}

it("schedules, lists, monitors and closes sessions", async () => {
  const app = createTestApp({ driver: "d1" })
  const examId = app.seed.exam({ status: "final" }).id
  const classId = app.seed.class().id
  const path = `/exams/${examId}/sessions`
  expect((await app.get(path)).body).toEqual([])

  const created = await app.post(path, { classId, ...schedule })
  expect(created.status).toBe(201)
  expect(created.body).toMatchObject({ classId, examId, ...schedule, status: "scheduled", createdAt: iso(0) })
  expect(created.body.sessionCode).toMatch(/^[0-9A-Z]{6}$/)
  const sessionId: string = created.body.id

  const past = app.seed.session({ examId, classId, opensAt: at(-600), closesAt: at(-500) })
  const next = app.seed.session({ examId, classId, opensAt: at(60), closesAt: at(120), status: "scheduled" })
  app.seed.question({ examId })
  app.seed.question({ examId, number: 2, status: "pending" })
  const siti = app.seed.attempt({ sessionId, studentName: "Siti", joinedAt: at(-5), submittedAt: at(-1) })
  app.seed.attempt({ sessionId, studentName: "Rudi", joinedAt: at(-40) })
  app.seed.attempt({ sessionId, studentName: "Budi", identifier: "07", joinedAt: at(-5), answers: draft })
  const done = app.seed.attempt({ sessionId: past.id, submittedAt: at(-550) })
  app.seed.result({ sessionId, examId, sessionStudentId: siti.id, score: 0 })
  app.seed.result({ sessionId: past.id, examId, sessionStudentId: done.id })
  app.seed.attempt({ sessionId: past.id, submittedAt: at(-550) })
  app.seed.result({ sessionId: past.id, examId })

  app.rowsReturned.length = 0
  const { body: list } = await app.get(path)
  expect(app.rowsReturned.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(9)
  const counts = { className: "5A", joinedCount: 3, submittedCount: 1, gradedCount: 1 }
  expect(list).toMatchObject([
    { id: next.id, effectiveStatus: "scheduled", joinedCount: 0, submittedCount: 0, gradedCount: 0 },
    { ...created.body, ...counts, effectiveStatus: "open" },
    { id: past.id, effectiveStatus: "closed", joinedCount: 3, submittedCount: 2, gradedCount: 2 }
  ])

  app.prepared.length = 0
  const { body: monitor } = await app.get(`/sessions/${sessionId}/monitor`)
  expect(app.prepared.length).toBeLessThanOrEqual(3)
  expect(JSON.stringify(monitor)).not.toContain("token")
  expect(monitor).toMatchObject({
    session: { ...created.body, ...counts, effectiveStatus: "open" },
    totalQuestions: 2,
    students: [
      { studentName: "Budi", identifier: "07", state: "in_progress", answeredCount: 3, score: null },
      { studentName: "Rudi", state: "expired", answeredCount: 0, score: null, submittedAt: null },
      { studentName: "Siti", state: "submitted", score: 0, submittedAt: iso(-1), deadlineAt: iso(25) }
    ]
  })

  vi.setSystemTime(at(1))
  const ended = { status: "closed", effectiveStatus: "closed", updatedAt: iso(1), ...counts }
  expect(await app.post(`/sessions/${sessionId}/close`)).toMatchObject({ status: 200, body: ended })
  expect((await app.get(path)).body[1]).toMatchObject(ended)
})

it("scopes monitor grades to the session and checks ownership before reading the roster", async () => {
  const app = createTestApp({ driver: "d1" })
  const { examId, id: sessionId } = app.seed.session()
  const sibling = app.seed.session({ examId }).id
  const a = app.seed.attempt({ sessionId })
  const b = app.seed.attempt({ sessionId: sibling })
  app.seed.result({ sessionId, examId, sessionStudentId: b.id })
  app.seed.result({ sessionId: sibling, examId, sessionStudentId: a.id })
  await expectReply(
    app.get(`/sessions/${sessionId}/monitor`, { as: "other" }),
    missing(`Session ${sessionId} not found`)
  )
  await expectReply(app.get("/sessions/nope/monitor"), missing("Session nope not found"))
  expect(app.prepared).toHaveLength(2)
  expect((await app.get(`/sessions/${sessionId}/monitor`)).body).toMatchObject({
    session: { joinedCount: 1, gradedCount: 1 },
    totalQuestions: 0,
    students: [{ id: a.id, score: null }]
  })
})

it("rejects drafts, invalid windows and missing records", async () => {
  const app = createTestApp()
  const classId = app.seed.class().id
  const draftExam = app.seed.exam().id
  const path = `/exams/${app.seed.exam({ status: "final" }).id}/sessions`
  const input = { classId, ...schedule }
  await expectReply(app.post("/exams/nope/sessions", input), missing("Exam nope not found"))
  await expectReply(app.get("/exams/nope/sessions"), missing("Exam nope not found"))
  await expectReply(app.post("/sessions/nope/close"), missing("Session nope not found"))
  await expectReply(
    app.post(`/exams/${draftExam}/sessions`, input),
    fail(400, { _tag: "ApiExamNotFinal", error: `Exam ${draftExam} is not final`, code: "EXAM_NOT_FINAL" })
  )
  for (
    const [opensAt, closesAt, error] of [
      ["besok pagi", iso(60), "Tanggal sesi tidak valid"],
      [iso(0), "nanti", "Tanggal sesi tidak valid"],
      [iso(60), iso(0), "Waktu tutup harus setelah waktu buka"],
      [iso(0), iso(0), "Waktu tutup harus setelah waktu buka"]
    ] as const
  ) {
    await expectReply(app.post(path, { classId, opensAt, closesAt }), badRequest(error))
  }
  await expectReply(app.post(path, { ...input, classId: "nope" }), missing("Class nope not found"))
  expect(app.rows("SELECT id FROM exam_sessions")).toEqual([])
  expect((await app.post(path, { ...input, durationMinutes: undefined })).body.durationMinutes).toBeNull()
})

it("draws a new code on collision and reports other insert failures at once", async () => {
  const app = createTestApp()
  const foreign = app.seed.exam({ userId: "other", title: "Lain" })
  app.seed.session({ examId: foreign.id, sessionCode: "AAAAAA" })
  const examId = app.seed.exam({ status: "final" }).id
  const input = { classId: app.seed.class().id, ...schedule }
  const create = () => app.post(`/exams/${examId}/sessions`, input)
  const codes = () => app.rows("SELECT exam_id, session_code FROM exam_sessions ORDER BY session_code")

  forceCodes("AAAAAA", "CCCCCC", "CCCCCC", "DDDDDD")
  const both = await Promise.all([create(), create()])
  expect(both.map((res) => res.body.sessionCode).sort()).toEqual(["CCCCCC", "DDDDDD"])
  expect((await app.get("/sessions/AAAAAA", anon)).body.title).toBe("Lain")
  const stored = codes()
  expect(stored.map((row) => row.exam_id)).toEqual([foreign.id, examId, examId])

  forceCodes("AAAAAA")
  await expectReply(create(), dbError("Session save failed: No free session code after 5 attempts"))
  app.store.exec("CREATE TRIGGER full BEFORE INSERT ON exam_sessions BEGIN SELECT RAISE(ABORT, 'disk quota'); END")
  const rng = forceCodes("EEEEEE")
  rng.mockClear()
  await expectReply(create(), dbError(expect.any(String)))
  expect(rng).toHaveBeenCalledTimes(6)
  expect(codes()).toEqual(stored)
})

it("hides another teacher's sessions and leaves them unchanged", async () => {
  const app = createTestApp()
  const ownClass = app.seed.class().id
  const ownExam = app.seed.exam({ status: "final" }).id
  const { classId, examId, sessionId } = seedForeignSession(app)
  const crossed = app.seed.session({ examId, classId: ownClass }).id
  const before = snapshot(app)
  const attempts: Array<[string, string, string, unknown?]> = [
    ["POST", `/exams/${examId}/sessions`, `Exam ${examId}`, { classId: ownClass, ...schedule }],
    ["GET", `/exams/${examId}/sessions`, `Exam ${examId}`],
    ["POST", `/exams/${ownExam}/sessions`, `Class ${classId}`, { classId, ...schedule }],
    ["GET", `/sessions/${sessionId}/monitor`, `Session ${sessionId}`],
    ["GET", `/sessions/${crossed}/monitor`, `Session ${crossed}`],
    ["POST", `/sessions/${sessionId}/close`, `Session ${sessionId}`],
    ["POST", `/sessions/${crossed}/close`, `Session ${crossed}`]
  ]
  for (const [method, path, target, json] of attempts) {
    expect((await app.call(method, path, json, anon)).status).toBe(401)
    await expectReply(app.call(method, path, json), missing(`${target} not found`))
  }
  expect(snapshot(app)).toEqual(before)
})

it("serves redacted questions only from the opening instant", async () => {
  const app = createTestApp({ driver: "d1" })
  const examId = app.seed.exam({ title: "Quiz", subject: null, subjectLabel: "  Sains  " }).id
  app.seed.session({ examId, sessionCode: "ABC123", opensAt: at(10), status: "scheduled" })
  seedQuestions(app, examId)
  const read = async (queries: number) => {
    app.prepared.length = 0
    const res = await app.get("/sessions/ABC123", anon)
    expect(res.status).toBe(200)
    expect(app.prepared).toHaveLength(queries)
    return res.body
  }
  await expectReply(app.get("/sessions/NOPE", anon), missing("Session not found"))
  expect(app.prepared).toHaveLength(1)

  const detail = { sessionCode: "ABC123", title: "Quiz", subject: "Sains", grade: 5, durationMinutes: null }
  const timing = { opensAt: iso(10), closesAt: iso(60), status: "scheduled" }
  vi.setSystemTime(at(10).getTime() - 1)
  expect(await read(1)).toEqual({ ...detail, ...timing, questions: [] })
  expect(app.prepared.join(" ")).not.toContain("questions")

  const base = { text: "2 + 2 = ?" }
  const questions = [
    { ...base, id: "one", number: 1, _tag: "mcq_single", options },
    { ...base, id: "many", number: 2, _tag: "mcq_multi", options },
    { ...base, id: "tf", number: 3, _tag: "true_false", statements: [{ text: "S0" }, { text: "S1" }, { text: "S2" }] }
  ]
  vi.setSystemTime(at(10))
  expect(await read(2)).toEqual({ ...detail, ...timing, questions })
  vi.setSystemTime(at(61))
  app.store.exec("UPDATE exam_sessions SET status='closed'; UPDATE exams SET subject_label=NULL")
  expect(await read(2)).toEqual({ ...detail, ...timing, status: "closed", subject: "Mata Pelajaran", questions })
})

it("enrolls a student, resumes the draft and keeps the first submission", async () => {
  const app = createTestApp()
  const { id: sessionId, sessionCode: code } = app.seed.session({ durationMinutes: 30 })
  const joined = await start(app, code, { studentName: "Siti", identifier: "07" })
  const attempt = { sessionId, studentId: null, studentName: "Siti", identifier: "07", joinedAt: iso(0) }
  expect(joined).toMatchObject({
    status: 201,
    body: { ...attempt, submittedAt: null, deadlineAt: iso(30), serverNow: iso(0), answers: {} }
  })
  const { id, token } = joined.body
  expect(token).toMatch(/^tok_/)
  const stored = () => app.row("SELECT answers, submitted_at FROM session_students WHERE token = ?", token)

  vi.setSystemTime(at(10))
  await expectReply(save(app, code, token), { status: 200, body: { ok: true, savedAt: iso(10) } })
  expect(stored()).toEqual({ answers: JSON.stringify(draft), submitted_at: null })
  expect(await start(app, code, { token })).toMatchObject({
    status: 201,
    body: { id, token, deadlineAt: iso(30), serverNow: iso(10), submittedAt: null, answers: draft }
  })

  await expectReply(submit(app, code, token), { status: 200, body: { ok: true } })
  const kept = { answers: JSON.stringify(final), submitted_at: NOW + 10 * MINUTE }
  expect(stored()).toEqual(kept)
  vi.setSystemTime(at(11))
  for (const write of writes) await expectReply(write(app, code, token, draft), submitted)
  app.store.exec("UPDATE exam_sessions SET status = 'closed'")
  for (const write of writes) await expectReply(write(app, code, token, draft), submitted)
  expect(stored()).toEqual(kept)
  expect(await start(app, code, { token })).toMatchObject({
    status: 201,
    body: { id, submittedAt: iso(10), answers: final }
  })
  expect(app.rows("SELECT id FROM session_students")).toHaveLength(1)
})

it.each([
  ["before opening", { opensAt: at(10) }, notOpen],
  ["at the closing instant", { closesAt: at(0) }, closed],
  ["after the teacher closed it", { status: "closed" as const }, closed],
  ["when closed before opening", { opensAt: at(10), status: "closed" as const }, closed]
])("refuses a new student %s", async (_, timing, expected) => {
  const app = createTestApp()
  const { sessionCode } = app.seed.session(timing)
  await expectReply(start(app, sessionCode, { studentName: "Siti" }), expected)
  await expectReply(start(app, sessionCode, { token: "unknown", studentName: "Siti" }), expected)
  expect(app.rows("SELECT id FROM session_students")).toEqual([])
})

it("rejects unknown codes, foreign tokens and malformed answers", async () => {
  const app = createTestApp()
  const { sessionCode: code } = app.seed.session()
  const { token: foreign } = app.seed.attempt({ sessionId: app.seed.session().id, joinedAt: at(-5) })
  const before = snapshot(app)
  await expectReply(start(app, "NOPE", { studentName: "Siti" }), missing("Session NOPE not found"))
  await expectReply(start(app, code, { token: foreign }), noEnrollment)
  for (const write of writes) {
    await expectReply(write(app, "NOPE", foreign), missing("Session NOPE not found"))
    for (const token of ["unknown", foreign]) await expectReply(write(app, code, token), noEnrollment)
    await expectReply(
      write(app, code, foreign, { one: single("z") }),
      fail(400, { error: "Data jawaban tidak valid", code: "BAD_REQUEST" })
    )
  }
  app.store.exec("CREATE TRIGGER skip BEFORE INSERT ON session_students BEGIN SELECT RAISE(IGNORE); END")
  await expectReply(start(app, code, { studentName: "Siti" }), badRequest("Enroll failed: No row returned"))
  expect(snapshot(app)).toEqual(before)

  app.store.exec("DROP TRIGGER skip")
  const fresh = await start(app, code, { token: foreign, studentName: "Ani" })
  expect(fresh.body).toMatchObject({ studentName: "Ani", identifier: null, deadlineAt: iso(60) })
  expect(fresh.body.token).not.toBe(foreign)
})

it.each([
  ["the personal deadline", { durationMinutes: 20 }],
  ["the session end without a duration", { closesAt: at(0), durationMinutes: null }],
  ["the session end with a zero duration", { closesAt: at(0), durationMinutes: 0 }],
  ["the session end when it comes first", { closesAt: at(0), durationMinutes: 45 }]
])("accepts writes until one minute after %s", async (_, timing) => {
  const app = createTestApp({ driver: "d1" })
  const { id: sessionId, sessionCode: code } = app.seed.session(timing)
  const [a, b, late] = [1, 2, 3].map(() => app.seed.attempt({ sessionId, joinedAt: at(-20), answers: {} }).token)
  expect((await start(app, code, { token: a })).body.deadlineAt).toBe(iso(0))

  vi.setSystemTime(at(1))
  for (const [write, token] of [[save, a!], [submit, b!]] as const) {
    app.prepared.length = 0
    expect((await write(app, code, token, draft)).status).toBe(200)
    expect(app.prepared).toHaveLength(2)
    expect(app.prepared[0]).not.toMatch(/answers|\*/i)
  }
  expect(app.rows("SELECT answers, submitted_at FROM session_students WHERE token IN (?, ?)", a, b)).toEqual([
    { answers: JSON.stringify(draft), submitted_at: null },
    { answers: JSON.stringify(draft), submitted_at: NOW + MINUTE }
  ])

  const before = snapshot(app)
  vi.setSystemTime(at(1).getTime() + 1)
  for (const write of writes) await expectReply(write(app, code, late!), closed)
  expect(snapshot(app)).toEqual(before)
})

it("gives no grace after the teacher closes and keeps the winner of a race", async () => {
  const app = createTestApp()
  const { id: sessionId, sessionCode: code } = app.seed.session({ durationMinutes: 30 })
  const { token } = app.seed.attempt({ sessionId, joinedAt: at(-5) })
  const racer = app.seed.attempt({ sessionId, joinedAt: at(-5) }).token

  const [saved, done] = await Promise.all([save(app, code, racer), submit(app, code, racer)])
  expect([200, 409]).toContain(saved.status)
  expect(done.status).toBe(200)
  expect(app.row("SELECT answers FROM session_students WHERE token = ?", racer).answers).toBe(JSON.stringify(final))

  app.store.exec("CREATE TRIGGER lost BEFORE UPDATE ON session_students BEGIN SELECT RAISE(IGNORE); END")
  for (const write of writes) await expectReply(write(app, code, token), submitted)
  app.store.exec("DROP TRIGGER lost")

  await app.post(`/sessions/${sessionId}/close`)
  const before = snapshot(app)
  for (const write of writes) await expectReply(write(app, code, token), closed)
  expect(snapshot(app)).toEqual(before)
})

it("keeps answer keys out of share, export and bank while a session is active", async () => {
  const app = createTestApp()
  const shared = { isPublic: true, publicShareSlug: "share", publishedAt: at(-90), bankedAt: at(-90) }
  const examId = app.seed.exam({ status: "final", ...shared }).id
  app.seed.question({ examId })
  const { id } = app.seed.session({ examId, opensAt: at(30), status: "scheduled" })
  const other = { as: "other" }
  const copy = () => app.post("/bank/use-sheet", { sourceExamId: examId }, other)

  const page = await app.get("/public/exams/share", anon)
  expect(page.status).toBe(404)
  expect(JSON.stringify(page.body)).not.toMatch(/correct/)
  expect((await app.get("/public/exams/share/export?format=pdf&variant=kunci", anon)).status).toBe(404)
  expect((await app.get(`/exams/${examId}`, other)).status).toBe(404)
  expect((await copy()).status).toBe(422)
  expect(app.rows("SELECT id FROM exams")).toHaveLength(1)

  await app.post(`/sessions/${id}/close`)
  expect((await app.get("/public/exams/share", anon)).status).toBe(200)
  expect((await app.get(`/exams/${examId}`, other)).status).toBe(200)
  expect((await copy()).status).toBe(201)
})

it.each([
  ["per student name", 1, 100, [["Budi"], ["Budi"], ["Siti"]], [201, 429, 201]],
  ["per school IP", 30, 2, [["Ani"], ["Cici"], ["Dedi"], ["Eka", "203.0.113.51"]], [201, 201, 429, 201]]
])("limits session starts %s", async (_, max, ceiling, starts, expected) => {
  const limit = (n: number) => ({ windows: [{ windowMs: MINUTE, max: n }] })
  const app = createTestApp({ publicBankRateLimit: { ...limit(max), ipCeiling: limit(ceiling) } })
  const { sessionCode } = app.seed.session()
  const statuses = []
  for (const [studentName, ip = "203.0.113.50"] of starts) {
    const headers = { "x-teacher-exam-peer": ip, "cf-connecting-ip": ip }
    statuses.push((await app.post(`/sessions/${sessionCode}/start`, { studentName }, { as: null, headers })).status)
  }
  expect(statuses).toEqual(expected)
})

it("limits autosave per student token behind a shared school IP", async () => {
  const app = createTestApp({ publicBankRateLimit: { windows: [{ windowMs: MINUTE, max: 2 }] } })
  const { id: sessionId, sessionCode } = app.seed.session()
  const headers = { "x-teacher-exam-peer": "203.0.113.50", "cf-connecting-ip": "203.0.113.50" }
  const tokens = ["a", "b", "c", "d"].map((token) => app.seed.attempt({ sessionId, token }).token)
  const statuses = []
  for (const token of [...tokens, "a", "a"]) {
    const res = await app.call("PUT", `/sessions/${sessionCode}/answers`, { token, answers: {} }, { as: null, headers })
    statuses.push(res.status)
  }
  expect(statuses).toEqual([200, 200, 200, 200, 200, 429])
})
