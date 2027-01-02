import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

it("leaves discussionMd out of the exam list and keeps it on the detail", async () => {
  const fixture = makeSqliteD1Fixture()
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
  try {
    fixture.store.exec(`
      INSERT INTO exams (id, user_id, title, grade, difficulty, discussion_md)
      VALUES ('sheet-1', 'teacher', 'Quiz', 5, 'sedang', 'Pembahasan panjang');
    `)
    const list = await (await app.request("/api/exams")).json() as Array<Record<string, unknown>>
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: "sheet-1", questionCount: 0 })
    expect(list[0]).not.toHaveProperty("discussionMd")

    const detail = await (await app.request("/api/exams/sheet-1")).json()
    expect(detail).toMatchObject({ discussionMd: "Pembahasan panjang" })
  } finally {
    await app.dispose()
    fixture.close()
  }
})
