import { Effect, Layer } from "effect"
import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { SessionService, SessionServiceLive } from "../session-service"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

it("lists participation without returning individual attempts or grades from D1", async ({ onTestFinished }) => {
  const { close, layer, rowsReturned, store } = makeSqliteD1Fixture()
  onTestFinished(close)
  store.exec(`
    INSERT INTO classes (id, user_id, name) VALUES ('c', 'teacher', '5A');
    INSERT INTO exams (id, user_id, title, grade, difficulty, status)
      VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'final');
    INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at)
      VALUES ('empty', 'e', 'c', 'EMPTY1', 1000, 5000), ('s', 'e', 'c', 'ABC123', 2000, 5000),
             ('pending', 'e', 'c', 'PEND01', 1500, 5000);
    INSERT INTO session_students (id, session_id, student_name, token, joined_at, submitted_at)
      VALUES ('a', 's', 'Ani', 'ta', 2000, 3000), ('b', 's', 'Budi', 'tb', 2000, NULL),
             ('c', 's', 'Cici', 'tc', 2000, 3000), ('d', 'pending', 'Dani', 'td', 2000, 3000);
    INSERT INTO session_results
      (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count)
      VALUES ('r1', 'a', 's', 'e', 'Ani', 0, 0, 2), ('r2', 'c', 's', 'e', 'Cici', 50, 1, 2);
  `)
  const summaries = await Effect.runPromise(
    Effect.gen(function*() {
      const sessions = yield* SessionService
      return yield* sessions.listExamSessions("teacher", "e")
    }).pipe(Effect.provide(SessionServiceLive.pipe(Layer.provide(layer))))
  )
  expect(summaries).toMatchObject([
    { id: "s", joinedCount: 3, submittedCount: 2, gradedCount: 2 },
    { id: "pending", joinedCount: 1, submittedCount: 1, gradedCount: 0 },
    { id: "empty", joinedCount: 0, submittedCount: 0, gradedCount: 0 }
  ])
  expect(rowsReturned.reduce((total, n) => total + n, 0)).toBeLessThanOrEqual(8)
})
