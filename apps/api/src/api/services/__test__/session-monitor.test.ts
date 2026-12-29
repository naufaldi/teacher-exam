import { Effect, Layer } from "effect"
import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { SessionService, SessionServiceLive } from "../session-service"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

it("reports participation and all questions in at most six monitor reads", async ({ onTestFinished }) => {
  const { close, layer, prepared, store } = makeSqliteD1Fixture()
  onTestFinished(close)
  store.exec(`
    INSERT INTO classes (id, user_id, name) VALUES ('c', 'teacher', '5A');
    INSERT INTO exams (id, user_id, title, grade, difficulty, status)
      VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'final');
    INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at)
      VALUES ('s', 'e', 'c', 'ABC123', 1000, 5000);
    INSERT INTO questions (id, exam_id, number, text, status)
      VALUES ('q1', 'e', 1, 'A', 'accepted'), ('q2', 'e', 2, 'B', 'pending');
    INSERT INTO session_students (id, session_id, student_name, token, joined_at, submitted_at)
      VALUES ('b', 's', 'Budi', 'tb', 2000, NULL), ('a', 's', 'Ani', 'ta', 2000, 3000);
    INSERT INTO session_results
      (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count)
      VALUES ('r', 'a', 's', 'e', 'Ani', 0, 0, 2);
  `)
  const monitor = await Effect.runPromise(
    Effect.gen(function*() {
      const sessions = yield* SessionService
      return yield* sessions.getSessionMonitor("teacher", "s")
    }).pipe(Effect.provide(SessionServiceLive.pipe(Layer.provide(layer))))
  )
  expect(monitor).toMatchObject({
    session: { className: "5A", joinedCount: 2, submittedCount: 1, gradedCount: 1 },
    totalQuestions: 2,
    students: [
      { studentName: "Ani", state: "submitted", score: 0 },
      { studentName: "Budi", state: "expired", score: null }
    ]
  })
  expect(prepared.length).toBeLessThanOrEqual(6)
})
