import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "./http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

it("edits only the teacher's question in at most three statements, preserving its figure", async ({ onTestFinished }) => {
  const { close, layer, prepared, store } = makeSqliteD1Fixture()
  onTestFinished(close)
  store.exec(`
    INSERT INTO exams (id, user_id, title, grade, difficulty, status, updated_at)
      VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'draft', 1000),
             ('f', 'other', 'Ujian', 5, 'sedang', 'draft', 1000);
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, payload)
      VALUES ('mine', 'e', 1, 'Luas?', '154', '24', '11', '0', 'a',
              '{"figure":{"type":"circle","radius":7,"label":"r = 7 cm"}}'),
             ('theirs', 'f', 1, 'Foreign', 'A', 'B', 'C', 'D', 'b', NULL);
  `)
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: layer })
  onTestFinished(() => app.dispose())
  const patch = (id: string) =>
    app.request(`/api/questions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "accepted" })
    })

  expect((await patch("theirs")).status).toBe(404)
  expect(prepared).toHaveLength(1)
  expect(store.prepare("SELECT status FROM questions WHERE id = 'theirs'").pluck().get()).toBe("pending")
  expect(store.prepare("SELECT updated_at FROM exams WHERE id = 'f'").pluck().get()).toBe(1000)

  prepared.length = 0
  const res = await patch("mine")
  expect(res.status).toBe(200)
  const figure = { type: "circle", radius: 7, label: "r = 7 cm" }
  expect(await res.json()).toMatchObject({ id: "mine", status: "accepted", figure })
  expect(store.prepare("SELECT status, payload FROM questions WHERE id = 'mine'").get()).toEqual({
    status: "accepted",
    payload: JSON.stringify({ figure })
  })
  expect(store.prepare("SELECT updated_at FROM exams WHERE id = 'e'").pluck().get()).toBeGreaterThan(1000)
  expect(prepared.length).toBeLessThanOrEqual(3)
})
