import { expect, it, vi } from "vitest"
import { createTestApp, type TestApp } from "../../__test__/sqlite-test-app"
import {
  at,
  dbError,
  expectReply,
  forbidden,
  graded,
  iso,
  missing,
  multi,
  seedForeignSession,
  seedQuestions,
  single,
  snapshot,
  trueFalse,
  useFrozenClock
} from "./delivery-helpers"

useFrozenClock()

const right = { one: single("b") }
const override = { score: 75, correctCount: 1, answers: [graded("one", 1, true)] }
const emptyStats = {
  participantCount: 0,
  averageScore: 0,
  highestScore: 0,
  lowestScore: 0,
  passingCount: 0,
  passingThreshold: 70
}
const grade = (app: TestApp, sessionId: string, gradedCount: number) =>
  expectReply(app.post(`/sessions/${sessionId}/grade`), { status: 200, body: { gradedCount } })
const scores = (app: TestApp) =>
  Object.fromEntries(
    app.rows("SELECT session_student_id AS id, score FROM session_results").map((r) => [r.id, r.score])
  )

function examSession(app: TestApp, values: Parameters<TestApp["seed"]["session"]>[0] = {}) {
  const session = app.seed.session(values)
  app.seed.question({ id: "one", examId: session.examId })
  return session
}

it("grades every question type and stores the per-question outcome", async () => {
  const app = createTestApp()
  const { examId, id: sessionId } = app.seed.session()
  seedQuestions(app, examId)
  const cases: Array<[unknown, Array<boolean>]> = [
    [{ one: single("b"), many: multi("c", "a"), tf: trueFalse(true, false, true) }, [true, true, true]],
    [{ one: single("a"), many: multi("a"), tf: trueFalse(true, null, true) }, [false, false, false]],
    [{ one: single("b"), many: multi("a", "b"), tf: trueFalse(true, false) }, [true, false, false]],
    [{ one: single("b"), many: multi("a", "c"), tf: trueFalse(null, null, null) }, [true, true, false]],
    [{ one: multi("b"), many: single("a"), tf: multi("a") }, [false, false, false]],
    [{ one: { _tag: "mcq_single", answer: 1 }, many: { _tag: "mcq_multi" }, tf: [] }, [false, false, false]],
    [{ one: "b", tf: { _tag: "true_false", answers: "x" } }, [false, false, false]],
    [null, [false, false, false]]
  ]
  cases.forEach(([answers], i) => app.seed.attempt({ id: `s${i}`, sessionId, submittedAt: at(0), answers }))
  await grade(app, sessionId, cases.length)

  const { body } = await app.get(`/sessions/${sessionId}/results`)
  expect(body).toMatchObject({ sessionId, examId, examTitle: "Ujian" })
  for (const [i, [, outcome]] of cases.entries()) {
    const correctCount = outcome.filter((ok) => ok).length
    expect(body.results.find((r: { sessionStudentId: string }) => r.sessionStudentId === `s${i}`)).toMatchObject({
      sessionId,
      examId,
      studentName: "Budi",
      correctCount,
      totalCount: 3,
      score: [0, 33, 67, 100][correctCount],
      gradedStatus: "auto",
      gradedAt: iso(0),
      answers: [
        graded("one", 1, outcome[0]!),
        graded("many", 2, outcome[1]!, "mcq_multi"),
        graded("tf", 3, outcome[2]!, "true_false")
      ]
    })
  }
  expect(body.stats).toEqual({
    participantCount: 8,
    averageScore: 25,
    highestScore: 100,
    lowestScore: 0,
    passingCount: 1,
    passingThreshold: 70
  })
  expect((await app.get(`/results/${body.results[0].id}`)).body).toEqual(body.results[0])
})

it("grades drafts only once their time is up or the session is closed", async () => {
  const app = createTestApp()
  const { id: sessionId } = examSession(app, { durationMinutes: 30 })
  app.seed.attempt({ id: "expired", sessionId, joinedAt: at(-40), answers: right })
  app.seed.attempt({ id: "grace", sessionId, joinedAt: at(-31), answers: right })
  app.seed.attempt({ id: "live", sessionId, joinedAt: at(-5), answers: right })
  app.seed.attempt({ id: "idle", sessionId, joinedAt: at(-40) })
  app.seed.attempt({ id: "zero", sessionId, joinedAt: at(-5), submittedAt: at(-1), answers: { one: single("a") } })

  await grade(app, sessionId, 2)
  expect(scores(app)).toEqual({ expired: 100, zero: 0 })
  vi.setSystemTime(at(0).getTime() + 1)
  await grade(app, sessionId, 1)
  await app.post(`/sessions/${sessionId}/close`)
  await grade(app, sessionId, 1)
  await grade(app, sessionId, 0)
  expect(scores(app)).toEqual({ expired: 100, zero: 0, grace: 100, live: 100 })
})

it("stores one result per student when grading runs twice at once", async () => {
  const app = createTestApp({ driver: "d1" })
  const { id: sessionId } = examSession(app)
  for (const id of ["a", "b"]) app.seed.attempt({ id, sessionId, submittedAt: at(0), answers: right })
  const path = `/sessions/${sessionId}/grade`
  expect((await Promise.all([app.post(path), app.post(path)])).map((res) => res.status)).toEqual([200, 200])
  await grade(app, sessionId, 0)
  expect(scores(app)).toEqual({ a: 100, b: 100 })

  const empty = app.seed.session().id
  app.seed.attempt({ id: "c", sessionId: empty, submittedAt: at(0), answers: right })
  await grade(app, empty, 1)
  expect(scores(app)["c"]).toBe(0)
})

it("grades 100 students in 20 statements within D1's 100-bind limit", async () => {
  const app = createTestApp({ driver: "d1" })
  const { examId, id: sessionId } = app.seed.session({ status: "closed" })
  const numbers = Array.from({ length: 20 }, (_, i) => i + 1)
  for (const number of numbers) app.seed.question({ id: `q${number}`, examId, number })
  for (let i = 0; i < 100; i++) {
    const answers = Object.fromEntries(numbers.map((n) => [`q${n}`, single(n <= i % 21 ? "b" : "a")]))
    app.seed.attempt({ id: `s${i}`, sessionId, submittedAt: at(0), answers })
  }
  await grade(app, sessionId, 100)
  expect(app.prepared).toHaveLength(20)
  expect(Math.max(...app.prepared.map((sql) => sql.split("?").length - 1))).toBeLessThanOrEqual(100)
  expect(scores(app)).toMatchObject({ s0: 0, s7: 35, s20: 100, s41: 100, s99: 75 })
})

it("overrides a grade manually and reports failed writes", async () => {
  const app = createTestApp()
  const { examId, id: sessionId } = examSession(app)
  const { id } = app.seed.result({ sessionId, examId, score: 0, correctCount: 0, createdAt: at(-5) })
  const path = `/results/${id}/grade`
  const manual = { id, ...override, gradedStatus: "manual", gradedAt: iso(0), updatedAt: iso(0), createdAt: iso(-5) }
  expect(await app.post(path, override)).toMatchObject({ status: 200, body: manual })
  expect((await app.get(`/results/${id}`)).body).toMatchObject(manual)

  app.seed.attempt({ sessionId, submittedAt: at(0), answers: right })
  app.store.exec(`CREATE TRIGGER full BEFORE INSERT ON session_results BEGIN SELECT RAISE(ABORT, 'full'); END;
    CREATE TRIGGER gone AFTER UPDATE ON session_results BEGIN DELETE FROM session_results WHERE id = NEW.id; END`)
  await expectReply(app.post(`/sessions/${sessionId}/grade`), dbError(expect.any(String)))
  await expectReply(app.post(path, override), dbError("Grading save failed: No row returned"))
})

it("reads only the newest graded session of an exam", async () => {
  const app = createTestApp({ driver: "d1" })
  const examId = app.seed.exam({ title: "Quiz" }).id
  const foreign = seedForeignSession(app)
  const read = async () => (await app.get(`/exams/${examId}/results`)).body
  for (const id of [foreign.examId, "nope"]) {
    await expectReply(app.get(`/exams/${id}/results`), forbidden(`Exam ${id} not owned`))
  }
  expect(app.prepared).toHaveLength(2)
  expect(await read()).toEqual({ sessionId: "", examId, examTitle: "Quiz", results: [], stats: emptyStats })

  for (const [id, created] of [["z", 10], ["a", 10], ["new", 20]] as const) {
    app.seed.session({ id, examId, createdAt: new Date(created) })
  }
  expect(await read()).toMatchObject({ sessionId: "new", results: [], stats: emptyStats })
  expect((await app.get("/sessions/new/results")).body).toMatchObject({ sessionId: "new", stats: emptyStats })

  app.seed.result({ id: "q", sessionId: "z", examId, score: 0 })
  app.seed.result({ id: "c", sessionId: "z", examId, score: 70, answers: override.answers, gradedAt: at(0) })
  app.seed.result({ sessionId: "a", examId })
  app.rowsReturned.length = 0
  expect(await read()).toMatchObject({
    sessionId: "z",
    results: [
      { id: "q", score: 0, answers: [], gradedAt: null },
      { id: "c", score: 70, answers: override.answers, gradedAt: iso(0) }
    ],
    stats: { ...emptyStats, participantCount: 2, averageScore: 35, highestScore: 70, passingCount: 1 }
  })
  expect(app.rowsReturned).toEqual([1, 2])

  app.seed.result({ id: "n", sessionId: "new", examId })
  expect(await read()).toMatchObject({ sessionId: "new", results: [{ id: "n" }] })
})

it("hides another teacher's results and leaves them unchanged", async () => {
  const app = createTestApp()
  const own = app.seed.exam().id
  const { examId, resultId, sessionId } = seedForeignSession(app)
  const crossed = app.seed.result({ sessionId, examId: own }).id
  const before = snapshot(app)
  const routes = (exam: string, session: string, result: string): Array<[string, string, string, unknown?]> => [
    ["GET", `/exams/${exam}/results`, ""],
    ["POST", `/sessions/${session}/grade`, `Session ${session} not found`],
    ["GET", `/sessions/${session}/results`, `Session ${session} not found`],
    ["GET", `/results/${result}`, `Result ${result} not found`],
    ["POST", `/results/${result}/grade`, `Result ${result} not found`, override],
    ["GET", `/results/${crossed}`, ""]
  ]
  for (const [method, path, , json] of routes(examId, sessionId, resultId)) {
    expect((await app.call(method, path, json, { as: null })).status).toBe(401)
    await expectReply(app.call(method, path, json), forbidden(`Exam ${examId} not owned`))
  }
  for (const [method, path, error, json] of routes("nope", "nope", "nope").slice(1, 5)) {
    await expectReply(app.call(method, path, json), missing(error))
  }
  expect(snapshot(app)).toEqual(before)

  app.store.exec("PRAGMA foreign_keys = OFF; DELETE FROM exam_sessions")
  await expectReply(app.get(`/results/${resultId}`), forbidden(`Exam ${examId} not owned`))
})
