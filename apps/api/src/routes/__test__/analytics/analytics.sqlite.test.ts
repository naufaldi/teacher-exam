import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

it("counts enrollments and questions without loading rows and keeps historical answers", async () => {
  const fixture = makeSqliteD1Fixture()
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
  try {
    fixture.store.exec(`
      INSERT INTO exams (id, user_id, title, grade, difficulty) VALUES ('e', 'teacher', 'Quiz', 5, 'sedang');
      INSERT INTO classes (id, user_id, name) VALUES ('c', 'teacher', '5A');
    `)
    const path = "/api/analytics/exams/e"
    const empty = await app.request(path)
    expect(await empty.json()).toMatchObject({
      sessionCount: 0,
      participantCount: 0,
      averageScore: 0,
      completionRate: 0,
      perQuestion: []
    })

    fixture.store.exec(`
      INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at) VALUES
        ('s1', 'e', 'c', 'ABC123', 1000, 5000), ('s2', 'e', 'c', 'XYZ456', 6000, 9000);
      INSERT INTO session_students (id, session_id, student_name, token) VALUES
        ('a', 's1', 'A', 'a'), ('b', 's2', 'B', 'b'), ('c', 's2', 'C', 'c');
      INSERT INTO session_results
        (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count, answers)
      VALUES
        ('r1', 'a', 's1', 'e', 'A', 59, 1, 2,
          '[{"questionId":"old","number":2,"type":"mcq_single","isCorrect":false}]'),
        ('r2', 'b', 's2', 'e', 'B', 80, 1, 2,
          '[{"questionId":"q","number":1,"type":"mcq_single","isCorrect":true}]');
    `)
    fixture.rowsReturned.length = 0
    const history = await app.request(path)
    expect(await history.json()).toMatchObject({
      sessionCount: 2,
      participantCount: 2,
      averageScore: 70,
      completionRate: 67,
      scoreDistribution: [
        { range: "0-59", count: 1 },
        { range: "60-69", count: 0 },
        { range: "70-79", count: 0 },
        { range: "80-100", count: 1 }
      ],
      perQuestion: [
        { questionId: "q", answeredCount: 1, correctRate: 100 },
        { questionId: "old", answeredCount: 1, correctRate: 0 }
      ]
    })

    fixture.store.exec("INSERT INTO questions (id, exam_id, number, text) VALUES ('q', 'e', 1, 'One')")
    const current = await app.request(path)
    expect(await current.json()).toMatchObject({ perQuestion: [{ questionId: "q" }] })
    expect(fixture.rowsReturned).toEqual([1, 2, 2, 1, 1, 1, 2, 2, 1, 1])
  } finally {
    await app.dispose()
    fixture.close()
  }
})
