import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildTestHandler } from "../../__test__/test-harness"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

const answers = { q: { _tag: "mcq_single", answer: "b" } }
let fixture: ReturnType<typeof makeSqliteD1Fixture>
let app: ReturnType<typeof buildTestHandler>

beforeEach(() => {
  vi.useFakeTimers({ now: 181_000, toFake: ["Date"] })
  fixture = makeSqliteD1Fixture()
  fixture.store.exec(`
    INSERT INTO classes (id, user_id, name) VALUES ('c', 'teacher', '5A');
    INSERT INTO exams (id, user_id, title, grade, difficulty, status)
      VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'final');
    INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, duration_minutes, status)
      VALUES ('s', 'e', 'c', 'ABC123', 0, 600000, 2, 'open'), ('other', 'e', 'c', 'XYZ456', 0, 600000, 2, 'open');
    INSERT INTO session_students (id, session_id, student_name, token, joined_at, answers)
      VALUES ('a', 's', 'Ani', 'mine', 1000, '{}'), ('b', 'other', 'Budi', 'foreign', 1000, '{}');
  `)
  app = buildTestHandler({ dbLayer: fixture.layer, authenticated: false })
})

afterEach(async () => {
  vi.useRealTimers()
  await app.dispose()
  fixture.close()
})

function write(action: "answers" | "submit", token = "mine", code = "ABC123") {
  return app.request(`/api/sessions/${code}/${action}`, {
    method: action === "answers" ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, answers })
  })
}

it.each(["answers", "submit"] as const)(
  "persists %s at the grace boundary without fetching prior answers",
  async (action) => {
    const res = await write(action)
    expect(res.status).toBe(200)
    expect(fixture.store.prepare("SELECT answers, submitted_at FROM session_students WHERE id='a'").get()).toEqual({
      answers: JSON.stringify(answers),
      submitted_at: action === "submit" ? 181_000 : null
    })
    expect(fixture.prepared).toHaveLength(2)
    expect(fixture.prepared[0]).not.toMatch(/answers|\*/i)
  }
)

it("distinguishes missing codes from wrong or cross-session tokens and denies expired writes", async () => {
  vi.setSystemTime(181_001)
  const missing = await write("answers", "mine", "MISSING")
  expect(missing.status).toBe(404)
  expect(await missing.json()).toMatchObject({ error: "Session MISSING not found" })
  for (const token of ["unknown", "foreign"]) {
    const res = await write("submit", token)
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ error: "Enrollment not found" })
  }
  expect((await write("answers")).status).toBe(403)
  expect(fixture.store.prepare("SELECT answers, submitted_at FROM session_students").all()).toEqual([
    { answers: "{}", submitted_at: null },
    { answers: "{}", submitted_at: null }
  ])
})

it("rejects an already submitted attempt before checking teacher closure", async () => {
  fixture.store.exec(
    "UPDATE session_students SET submitted_at=10000 WHERE id='a'; UPDATE exam_sessions SET status='closed'"
  )
  expect((await write("answers")).status).toBe(409)
  expect((await write("submit", "foreign", "XYZ456")).status).toBe(403)
})
