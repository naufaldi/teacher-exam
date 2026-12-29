import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

it.each(["/api/bank/sheets", "/api/bank/sheets/public"])(
  "counts accepted questions within two reads even at the page limit on %s",
  async (path) => {
    const fixture = makeSqliteD1Fixture()
    const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
    try {
      fixture.store.exec(`
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<101)
        INSERT INTO exams(id,user_id,title,grade,difficulty,status,is_public,banked_at)
          SELECT 'e'||i,'teacher','Quiz',5,'mudah','final',1,i FROM n;
        INSERT INTO exams(id,user_id,title,grade,difficulty,status,is_public,banked_at) VALUES
          ('hidden','other','Private',5,'mudah','final',0,102),
          ('draft','teacher','Draft',5,'mudah','draft',1,103);
        INSERT INTO questions(id,exam_id,number,text,status) VALUES
          ('a','e101',1,'First','accepted'), ('b','e101',2,'Target','pending'),
          ('c','e1',1,'Target','pending');
      `)
      const response = await app.request(`${path}?limit=100`)
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.total).toBe(101)
      expect(body.data).toHaveLength(100)
      expect(body.data[0]).toMatchObject({ id: "e101", questionCount: 1 })
      expect(body.data[99]).toMatchObject({ id: "e2", questionCount: 0 })
      expect(fixture.prepared).toHaveLength(2)

      const search = await app.request(`${path}?search=target&limit=1&page=2`)
      expect(await search.json()).toMatchObject({ total: 2, data: [{ id: "e1", questionCount: 0 }] })
      expect(fixture.prepared).toHaveLength(4)
    } finally {
      await app.dispose()
      fixture.close()
    }
  }
)
