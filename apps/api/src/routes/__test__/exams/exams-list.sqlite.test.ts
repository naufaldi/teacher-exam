import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

it("lists all owned exams and accepted counts in one bounded D1 query at 100 exams", async () => {
  const fixture = makeSqliteD1Fixture()
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
  try {
    fixture.store.exec(`
      WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM seq WHERE n < 100)
      INSERT INTO exams (id, user_id, title, grade, difficulty, created_at)
      SELECT 'sheet-' || n, 'teacher', 'Quiz', 5, 'sedang', 1700000000000 + n FROM seq;
      INSERT INTO exams (id, user_id, title, grade, difficulty)
      VALUES ('foreign', 'other', 'Other', 5, 'sedang');
      INSERT INTO questions (id, exam_id, number, text, correct_answer, status) VALUES
        ('a', 'sheet-100', 1, 'One', 'b', 'accepted'),
        ('b', 'sheet-100', 2, 'Two', 'b', 'accepted'),
        ('c', 'sheet-100', 3, 'Three', 'b', 'pending'),
        ('d', 'foreign', 1, 'Other', 'b', 'accepted');
    `)
    const response = await app.request("/api/exams")
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject(
      Array.from({ length: 100 }, (_, i) => ({ id: `sheet-${100 - i}`, questionCount: i === 0 ? 2 : 0 }))
    )
    expect(fixture.prepared).toHaveLength(1)
    expect(fixture.prepared[0]?.match(/\?/g)).toHaveLength(2)
  } finally {
    await app.dispose()
    fixture.close()
  }
})
