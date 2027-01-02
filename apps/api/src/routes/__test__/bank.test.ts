import { expect, it } from "vitest"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { banked, examApp, expectError, invalid, notFound, snapshot } from "./exam-fixtures"

const missing = (id: string) => notFound(`Bank sheet ${id} not found`)
const use = (app: TestApp, sourceExamId: string) => app.post("/bank/use-sheet", { sourceExamId })
const ids = async (app: TestApp, path: string) =>
  (await app.get(path)).body.data.map((sheet: { id: string }) => sheet.id)

it("returns the exact private and public shape of a sheet", async () => {
  const app = examApp()
  app.seed.exam({ ...banked, id: "e", topics: ["Pecahan"], examType: "TKA", createdAt: new Date(500) })
  app.seed.question({ examId: "e" })
  app.seed.question({ examId: "e", number: 2, status: "pending" })
  const content = {
    id: "e",
    title: "Ujian",
    subject: "matematika",
    subjectLabel: null,
    grade: 5,
    difficulty: "sedang",
    topics: ["Pecahan"],
    examType: "tka",
    status: "final",
    isPublic: true,
    questionCount: 1,
    bankedAt: new Date(1000).toISOString(),
    createdAt: new Date(500).toISOString()
  }
  const own = { ...content, userId: "teacher" }
  const open = { ...content, authorName: "Test" }
  expect((await app.get("/bank/sheets")).body).toEqual({ data: [own], total: 1, page: 1, limit: 20 })
  expect((await app.get("/bank/sheets/e")).body).toEqual(own)
  expect((await app.get("/bank/sheets/public", { as: null })).body).toEqual({
    data: [open],
    total: 1,
    page: 1,
    limit: 20
  })
  expect((await app.get("/bank/sheets/public/e", { as: null })).body).toEqual(open)
  expect((await app.get("/bank/sheets", { as: null })).status).toBe(401)
})

it.each(["/bank/sheets", "/bank/sheets/public"])("pages %s within two D1 reads", async (path) => {
  const app = examApp({ driver: "d1" })
  app.store.exec(`
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<101)
    INSERT INTO exams(id,user_id,title,grade,difficulty,status,is_public,banked_at,topics)
      SELECT 'e'||i,'teacher','Quiz',5,'mudah','final',1,i,'["Pecahan"]' FROM n;
    INSERT INTO exams(id,user_id,title,grade,difficulty,status,is_public,banked_at) VALUES
      ('hidden','other','Private',5,'mudah','final',0,102), ('draft','teacher','Draft',5,'mudah','draft',1,103),
      ('unbanked','teacher','Lama',5,'mudah','final',1,NULL);
    INSERT INTO questions(id,exam_id,number,text,status) VALUES
      ('a','e101',1,'First','accepted'), ('b','e101',2,'Target','pending'), ('c','e1',1,'Target','pending')`)
  const { body } = await app.get(`${path}?limit=100`)
  expect(body.total).toBe(101)
  expect(body.data).toHaveLength(100)
  expect(body.data[0]).toMatchObject({ id: "e101", questionCount: 1 })
  expect(body.data[99]).toMatchObject({ id: "e2", questionCount: 0 })
  expect(app.prepared).toHaveLength(2)
  expect((await app.get(`${path}?search=target&limit=1&page=2`)).body).toMatchObject({
    total: 2,
    data: [{ id: "e1", questionCount: 0 }]
  })
  expect(app.prepared).toHaveLength(4)

  app.prepared.length = 0
  const total = async (topic: string) => (await app.get(`${path}?topic=${encodeURIComponent(topic)}`)).body.total
  expect([await total("pECAH"), await total("%"), await total("x".repeat(80))]).toEqual([101, 0, 0])
  expect(app.prepared.join(" ")).not.toMatch(/like/i)
})

it("filters and sorts sheets", async () => {
  const app = examApp()
  app.seed.exam({ ...banked, id: "a", difficulty: "sulit", createdAt: new Date(3), bankedAt: new Date(1) })
  app.seed.exam({ ...banked, id: "b", difficulty: "mudah", createdAt: new Date(1), bankedAt: new Date(3) })
  app.seed.exam({
    ...banked,
    id: "c",
    subject: "ipas",
    grade: 3,
    title: "Cahaya",
    createdAt: new Date(2),
    bankedAt: new Date(2)
  })
  app.seed.exam({
    ...banked,
    id: "d",
    userId: "other",
    bankedAt: new Date(0),
    createdAt: new Date(0),
    difficulty: "sulit"
  })
  for (const path of ["/bank/sheets", "/bank/sheets/public"]) {
    const mine = async (query: string) => (await ids(app, `${path}?${query}`)).filter((id: string) => id !== "d")
    expect(await mine("")).toEqual(["b", "c", "a"])
    expect(await mine("sort=terpopuler")).toEqual(["a", "c", "b"])
    expect(await mine("sort=kesulitan")).toEqual(["b", "c", "a"])
    expect(await mine("subject=ipas")).toEqual(["c"])
    expect(await mine("grade=3")).toEqual(["c"])
    expect(await mine("difficulty=mudah")).toEqual(["b"])
    expect(await mine("search=CAHAYA")).toEqual(["c"])
  }
  expect(await ids(app, "/bank/sheets?author=other")).toEqual(["b", "c", "a"])
  expect(await ids(app, "/bank/sheets/public?author=OTH")).toEqual(["d"])
  expect((await app.get("/bank/sheets/public?author=oth")).body.total).toBe(1)
})

it("changes visibility of an owned sheet", async () => {
  const app = examApp()
  const { id } = app.seed.exam({ ...banked, updatedAt: new Date(1) })
  expect((await app.patch(`/bank/sheets/${id}`, {})).body).toMatchObject({ isPublic: true, questionCount: 0 })
  expect(app.row("SELECT updated_at AS u FROM exams").u).toBe(1)
  expect((await app.patch(`/bank/sheets/${id}`, { isPublic: false })).body.isPublic).toBe(false)
  expect((await app.get(`/bank/sheets/${id}`)).body.isPublic).toBe(false)
  await expectError(app.get(`/bank/sheets/public/${id}`, { as: null }), 404, missing(id))
})

it("hides other teachers' sheets and unbanked exams", async () => {
  const app = examApp()
  const hidden = app.seed.exam({ ...banked, userId: "other", isPublic: false })
  const open = app.seed.exam({ ...banked, userId: "other" })
  const draft = app.seed.exam({ ...banked, status: "draft" })
  const before = snapshot(app)
  for (const { id } of [hidden, open, draft, { id: "none" }]) {
    await expectError(app.get(`/bank/sheets/${id}`), 404, missing(id))
    await expectError(app.patch(`/bank/sheets/${id}`, { isPublic: id === hidden.id }), 404, missing(id))
  }
  for (const id of [hidden.id, draft.id, "none"]) {
    await expectError(app.get(`/bank/sheets/public/${id}`, { as: null }), 404, missing(id))
  }
  expect(snapshot(app)).toEqual(before)
})

it("reuses a sheet, dropping another teacher's school, date, context and source", async () => {
  const app = examApp()
  const source = {
    ...banked,
    title: "Matematika / Kelas 5 / UAS / Pecahan Senilai / 1 Jun 2026",
    topics: ["Pecahan Senilai"],
    reviewMode: "slow" as const,
    schoolName: "SD Asal",
    examType: "sas",
    examDate: "2026-06-01",
    classContext: "Konteks asal",
    sourceMode: "combine" as const
  }
  const reuse = async (values: object) => {
    const { id } = app.seed.exam({ ...source, ...values })
    app.seed.question({ examId: id })
    app.seed.question({ examId: id, number: 2, status: "pending" })
    const { body, status } = await use(app, id)
    expect({ status, body }).toEqual({ status: 201, body: { examId: expect.any(String), reviewMode: "slow" } })
    expect(app.rows("SELECT number, status FROM questions WHERE exam_id = ?", body.examId)).toEqual([
      { number: 1, status: "accepted" }
    ])
    return app.row(
      "SELECT user_id, status, title, school_name, exam_date, class_context, source_mode FROM exams WHERE id = ?",
      body.examId
    )
  }
  expect(await reuse({ userId: "other", title: "Judul Guru Lain" })).toEqual({
    user_id: "teacher",
    status: "draft",
    title: "Matematika / Kelas 5 / UAS / Pecahan Senilai",
    school_name: null,
    exam_date: null,
    class_context: null,
    source_mode: "default"
  })
  expect(await reuse({ isPublic: false })).toEqual({
    user_id: "teacher",
    status: "draft",
    title: source.title,
    school_name: "SD Asal",
    exam_date: "2026-06-01",
    class_context: "Konteks asal",
    source_mode: "combine"
  })
})

it("explains why a sheet cannot be reused", async () => {
  const app = examApp()
  const draft = app.seed.exam()
  const hidden = app.seed.exam({ ...banked, userId: "other", isPublic: false })
  const busy = app.seed.exam({ ...banked, userId: "other" })
  const empty = app.seed.exam(banked)
  for (const { id } of [hidden, busy]) app.seed.question({ examId: id })
  app.seed.question({ examId: empty.id, status: "pending" })
  app.seed.session({ examId: busy.id })
  app.seed.session({ examId: empty.id })
  const before = snapshot(app)
  await expectError(use(app, draft.id), 422, invalid("Lembar tidak ditemukan di bank"))
  await expectError(use(app, hidden.id), 422, invalid("Lembar tidak tersedia"))
  await expectError(use(app, busy.id), 422, invalid("Lembar sedang dipakai untuk ujian aktif"))
  await expectError(use(app, empty.id), 422, invalid("Lembar tidak memiliki soal"))
  expect(snapshot(app)).toEqual(before)
})
