import { describe, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

it("reads only the newest graded session in one snapshot after checking ownership", async () => {
  const fixture = makeSqliteD1Fixture()
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
  const read = () => app.request("/api/exams/exam/results")
  try {
    fixture.store.exec(`
      INSERT INTO classes (id,user_id,name) VALUES ('class','teacher','5A');
      INSERT INTO exams (id,user_id,title,grade,difficulty) VALUES
        ('exam','teacher','Quiz',5,'sedang'), ('foreign','other','Other',5,'sedang');
    `)
    for (const id of ["foreign", "missing"]) {
      expect((await app.request(`/api/exams/${id}/results`)).status).toBe(403)
    }
    expect(fixture.prepared).toHaveLength(2)
    expect(await (await read()).json()).toMatchObject({ sessionId: "", results: [], stats: { participantCount: 0 } })
    fixture.store.exec(`
      INSERT INTO exam_sessions (id,exam_id,class_id,session_code,opens_at,closes_at,created_at) VALUES
        ('z','exam','class','Z',1,2,10), ('a','exam','class','A',1,2,10),
        ('new','exam','class','N',1,2,20), ('other','foreign','class','O',1,2,30);
    `)
    expect(await (await read()).json()).toMatchObject({ sessionId: "new", results: [], stats: { averageScore: 0 } })
    fixture.store.exec(`
      INSERT INTO session_students (id,session_id,student_name,token,joined_at) VALUES
        ('q','z','Zia','q',1), ('c','z','Ayu','c',1), ('b','a','Adi','b',1), ('d','other','Dea','d',1);
      INSERT INTO session_results (id,session_student_id,session_id,exam_id,student_name,score,correct_count,total_count,answers,graded_at) VALUES
        ('q','q','z','exam','Zia',0,0,1,NULL,NULL),
        ('c','c','z','exam','Ayu',100,1,1,'[{"questionId":"one","number":1,"type":"mcq_single","isCorrect":true}]',1000),
        ('b','b','a','exam','Adi',50,1,2,NULL,NULL),
        ('d','d','other','foreign','Dea',50,1,2,NULL,NULL);
    `)
    fixture.rowsReturned.length = 0
    const response = await read()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      sessionId: "z",
      examTitle: "Quiz",
      results: [
        { id: "q", score: 0, answers: [], gradedAt: null },
        { id: "c", score: 100, answers: [{ questionId: "one", isCorrect: true }], gradedAt: "1970-01-01T00:00:01.000Z" }
      ],
      stats: {
        participantCount: 2,
        averageScore: 50,
        highestScore: 100,
        lowestScore: 0,
        passingCount: 1,
        passingThreshold: 70
      }
    })
    expect(fixture.rowsReturned).toEqual([1, 2])
  } finally {
    await app.dispose()
    fixture.close()
  }
})

async function readHistory(includeNewest: boolean) {
  const fixture = makeSqliteD1Fixture()
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
  try {
    fixture.store.exec(`
        INSERT INTO classes (id,user_id,name) VALUES ('class','teacher','5A');
        INSERT INTO exams (id,user_id,title,grade,difficulty) VALUES ('exam-1','teacher','Quiz',5,'sedang');
        INSERT INTO exam_sessions (id,exam_id,class_id,session_code,opens_at,closes_at,created_at) VALUES
          ('ses-graded','exam-1','class','OLD',1,2,10), ('ses-new','exam-1','class','NEW',1,2,20);
        INSERT INTO session_students (id,session_id,student_name,token,joined_at) VALUES
          ('s1','ses-graded','Zia','q',1), ('s2','ses-new','Ayu','c',1);
      `)
    fixture.store.prepare(`
      INSERT INTO session_results (id,session_student_id,session_id,exam_id,student_name,score,correct_count,total_count)
        SELECT id,id,session_id,'exam-1',student_name,100,1,1 FROM session_students WHERE id = 's1' OR ?
    `).run(Number(includeNewest))
    const res = await app.request("/api/exams/exam-1/results")
    return { status: res.status, body: await res.json() as Record<string, unknown> }
  } finally {
    await app.dispose()
    fixture.close()
  }
}

describe("Koreksi reads the latest session of an exam", () => {
  it("returns results of the most recently created session", async () => {
    const { body, status } = await readHistory(true)
    expect(status).toBe(200)
    expect(body["sessionId"]).toBe("ses-new")
    expect((body["results"] as Array<unknown>).length).toBe(1)
  })
})

describe("Koreksi skips a newer session that has no grades yet", () => {
  it("returns the latest session that already has graded results", async () => {
    const { body, status } = await readHistory(false)
    expect(status).toBe(200)
    expect(body["sessionId"]).toBe("ses-graded")
    expect((body["results"] as Array<unknown>).length).toBe(1)
  })
})
