import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

it("loads public metadata once and reads redacted questions only from the opening instant", async () => {
  const fixture = makeSqliteD1Fixture()
  const app = buildHttpApiTestApp({ authenticated: false, dbLayer: fixture.layer })
  const now = vi.spyOn(Date, "now").mockReturnValue(999)
  try {
    fixture.store.exec(`
      INSERT INTO classes (id,user_id,name) VALUES ('c','teacher','5A');
      INSERT INTO exams (id,user_id,title,grade,difficulty,subject_label)
        VALUES ('e','teacher','Quiz',5,'sedang','  Sains  ');
      INSERT INTO exam_sessions (id,exam_id,class_id,session_code,opens_at,closes_at)
        VALUES ('s','e','c','ABC123',1000,2000);
      INSERT INTO questions (id,exam_id,number,text,type,payload)
        VALUES ('q','e',1,'Benar?','true_false','{"statements":[{"text":"A","answer":true},{"text":"B","answer":false}]}');
    `)
    expect((await app.request("/api/sessions/UNKNOWN")).status).toBe(404)
    expect(fixture.prepared).toHaveLength(1)
    const read = async () => {
      fixture.prepared.length = 0
      const response = await app.request("/api/sessions/ABC123")
      expect(response.status).toBe(200)
      return response.json()
    }
    const detail = {
      sessionCode: "ABC123",
      title: "Quiz",
      subject: "Sains",
      grade: 5,
      durationMinutes: null,
      opensAt: "1970-01-01T00:00:01.000Z",
      closesAt: "1970-01-01T00:00:02.000Z",
      status: "scheduled"
    }
    expect(await read()).toEqual({ ...detail, questions: [] })
    expect(fixture.prepared.join(" ")).not.toContain("questions")
    expect(fixture.prepared).toHaveLength(1)

    now.mockReturnValue(1000)
    const questions = [{
      id: "q",
      number: 1,
      text: "Benar?",
      _tag: "true_false",
      statements: [{ text: "A" }, { text: "B" }]
    }]
    expect(await read()).toEqual({ ...detail, questions })
    expect(fixture.prepared).toHaveLength(2)

    now.mockReturnValue(2001)
    fixture.store.exec("UPDATE exam_sessions SET status='closed'; UPDATE exams SET subject_label=NULL")
    expect(await read()).toEqual({ ...detail, status: "closed", subject: "Mata Pelajaran", questions })
    expect(fixture.prepared).toHaveLength(2)
  } finally {
    now.mockRestore()
    await app.dispose()
    fixture.close()
  }
})
