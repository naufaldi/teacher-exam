import { expect, it } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { expectReply, forbidden, graded, missing, seedForeignSession, snapshot } from "./delivery-helpers"

const bands = (...counts: Array<number>) =>
  ["0-59", "60-69", "70-79", "80-100"].map((range, i) => ({ range, count: counts[i] ?? 0 }))
const stat = (questionId: string, number: number, correctRate: number, answeredCount: number) => ({
  questionId,
  number,
  type: "mcq_single",
  correctRate,
  answeredCount
})

it("aggregates exam analytics across sessions without loading roster rows", async () => {
  const app = createTestApp({ driver: "d1" })
  seedForeignSession(app)
  const examId = app.seed.exam({ title: "Quiz" }).id
  const read = async () => (await app.get(`/analytics/exams/${examId}`)).body
  const base = { examId, examTitle: "Quiz" }
  expect(await read()).toEqual({
    ...base,
    sessionCount: 0,
    participantCount: 0,
    averageScore: 0,
    completionRate: 0,
    scoreDistribution: bands(),
    perQuestion: []
  })

  const first = app.seed.session({ examId }).id
  const second = app.seed.session({ examId }).id
  app.seed.attempt({ sessionId: second })
  app.seed.result({ sessionId: first, examId, score: 59, answers: [graded("old", 2, false)] })
  app.seed.result({ sessionId: second, examId, score: 80, answers: [graded("q", 1, true)] })
  app.rowsReturned.length = 0
  expect(await read()).toEqual({
    ...base,
    sessionCount: 2,
    participantCount: 2,
    averageScore: 70,
    completionRate: 67,
    scoreDistribution: bands(1, 0, 0, 1),
    perQuestion: [stat("q", 1, 100, 1), stat("old", 2, 0, 1)]
  })
  app.seed.question({ id: "q", examId })
  expect((await read()).perQuestion).toEqual([stat("q", 1, 100, 1)])
  expect(app.rowsReturned).toEqual([1, 2, 2, 1, 1, 1, 2, 2, 1, 1])

  app.seed.result({ sessionId: first, examId, score: 60, answers: [graded("q", 1, false)] })
  app.seed.result({ sessionId: first, examId, score: 79 })
  expect(await read()).toMatchObject({
    scoreDistribution: bands(1, 1, 1, 1),
    perQuestion: [stat("q", 1, 50, 2)]
  })
})

it("aggregates class analytics across distinct exams", async () => {
  const app = createTestApp()
  seedForeignSession(app)
  const classId = app.seed.class({ name: "Kelas 5A" }).id
  const read = async () => (await app.get(`/analytics/classes/${classId}`)).body
  const base = { classId, className: "Kelas 5A" }
  expect(await read()).toEqual({ ...base, examCount: 0, participantCount: 0, averageScore: 0 })

  const examId = app.seed.exam().id
  const a = app.seed.session({ examId, classId })
  const b = app.seed.session({ examId, classId })
  const c = app.seed.session({ classId })
  const elsewhere = app.seed.session({ examId })
  for (const [session, score] of [[a, 60], [b, 80], [c, 100], [elsewhere, 0]] as const) {
    app.seed.result({ sessionId: session.id, examId: session.examId, score })
  }
  expect(await read()).toEqual({ ...base, examCount: 2, participantCount: 3, averageScore: 80 })
})

it("hides another teacher's analytics and leaves their data unchanged", async () => {
  const app = createTestApp()
  const { classId, examId } = seedForeignSession(app)
  const before = snapshot(app)
  for (const [kind, label, id] of [["exams", "Exam", examId], ["classes", "Class", classId]]) {
    expect((await app.get(`/analytics/${kind}/${id}`, { as: null })).status).toBe(401)
    await expectReply(app.get(`/analytics/${kind}/${id}`), forbidden(`${label} ${id} not owned`))
    await expectReply(app.get(`/analytics/${kind}/nope`), missing(`${label} nope not found`))
  }
  expect(snapshot(app)).toEqual(before)
})
