import { expect, it } from "vitest"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { dbError, examApp, expectError, notFound } from "./exam-fixtures"

const config = {
  subject: "ipas",
  grade: 5,
  difficulty: "sedang",
  topics: ["Energi", "Gerak"],
  reviewMode: "fast",
  examType: "latihan",
  totalSoal: 20,
  composition: { mcqSingle: 15, mcqMulti: 0, trueFalse: 5 }
}
const pdfConfig = {
  sourceMode: "pdf_guru",
  subjectLabel: "Seni Budaya",
  grade: 4,
  difficulty: "mudah",
  topics: ["Alat musik tradisional"],
  freeTopic: "Alat musik tradisional",
  pdfUploadId: "pdf-1",
  reviewMode: "fast"
} as const
const missing = (id: string) => notFound(`Template ${id} not found`)
const read = async (app: TestApp, id: string) => (await app.get(`/exams/${id}/generate-config`)).body

it("creates, lists, updates, applies and deletes templates", async () => {
  const app = examApp({ driver: "d1" })
  app.seed.template({ userId: "other", config })
  expect((await app.get("/templates", { as: null })).status).toBe(401)
  expect((await app.get("/templates")).body).toEqual([])

  const created = await app.post("/templates", { name: "Lama", config })
  const { id } = created.body
  expect(created.status).toBe(201)
  expect(created.body).toEqual({
    id,
    userId: "teacher",
    name: "Lama",
    description: null,
    config,
    usageCount: 0,
    createdAt: expect.any(String),
    updatedAt: expect.any(String)
  })
  app.store.exec("UPDATE exam_templates SET created_at = 1, updated_at = 1")
  const second = (await app.post("/templates", { name: "Seni", description: "Musik", config: pdfConfig })).body
  expect(second.description).toBe("Musik")
  expect((await app.get("/templates")).body).toMatchObject([{ id: second.id }, { id }])
  expect((await app.post("/templates", { name: "Bad", config: { ...config, topics: [] } })).status).toBe(400)

  expect((await app.patch(`/templates/${id}`, { name: "Baru" })).body).toMatchObject({ name: "Baru", config })
  expect(app.row("SELECT updated_at AS u FROM exam_templates WHERE id = ?", id).u).toBeGreaterThan(1)
  expect((await app.patch(`/templates/${second.id}`, { description: null, config })).body).toMatchObject({
    name: "Seni",
    description: null,
    config
  })
  await app.patch(`/templates/${second.id}`, { config: pdfConfig })
  expect((await app.post(`/templates/${second.id}/apply`)).body).toEqual({ ...pdfConfig, templateId: second.id })
  await app.post(`/templates/${second.id}/apply`)
  expect((await app.get("/templates")).body[0].usageCount).toBe(2)

  expect((await app.del(`/templates/${id}`)).status).toBe(204)
  await expectError(app.del(`/templates/${id}`), 404, missing(id))
})

it("hides another teacher's template and leaves it unchanged", async () => {
  const app = examApp()
  const { id } = app.seed.template({ userId: "other", config })
  const exam = app.seed.exam({ userId: "other" })
  const before = app.rows("SELECT * FROM exam_templates")
  await expectError(app.patch(`/templates/${id}`, { name: "x" }), 404, missing(id))
  await expectError(app.del(`/templates/${id}`), 404, missing(id))
  await expectError(app.post(`/templates/${id}/apply`), 404, missing(id))
  await expectError(app.get(`/exams/${exam.id}/generate-config`), 404, notFound(`Exam ${exam.id} not found`))
  expect((await app.get(`/exams/${exam.id}/generate-config`, { as: null })).status).toBe(401)
  expect(app.rows("SELECT * FROM exam_templates")).toEqual(before)
})

it("reports a failed template insert", async () => {
  const app = examApp()
  app.store.exec("CREATE TRIGGER skip BEFORE INSERT ON exam_templates BEGIN SELECT RAISE(IGNORE); END")
  await expectError(
    app.post("/templates", { name: "T", config }),
    500,
    dbError("Template save failed: No row returned")
  )
})

it("recovers Generate settings from an exam", async () => {
  const app = examApp({ driver: "d1" })
  const settings = {
    title: "UTS IPAS",
    subject: "ipas",
    grade: 5,
    difficulty: "sulit",
    topics: ["Bab 1: Cahaya"],
    reviewMode: "slow",
    examType: "sts",
    classContext: "Fokus eksperimen"
  } as const
  const { id } = app.seed.exam({ ...settings, topics: [...settings.topics] })
  const types = ["mcq_single", "mcq_single", "mcq_single", "mcq_multi", "mcq_multi", "true_false"]
  types.forEach((type, i) => app.seed.question({ examId: id, number: i + 1, type }))
  expect(await read(app, id)).toEqual({
    ...settings,
    sourceMode: "default",
    totalSoal: 6,
    composition: { mcqSingle: 3, mcqMulti: 2, trueFalse: 1 }
  })

  app.seed.pdfUpload({ id: "pdf-1" })
  const art = app.seed.exam({
    ...pdfConfig,
    topics: [...pdfConfig.topics],
    title: "Seni",
    subject: null,
    examType: "TKA"
  })
  app.seed.questions(art.id, 2)
  expect(await read(app, art.id)).toEqual({ ...pdfConfig, title: "Seni", examType: "tka" })
  app.store.exec("UPDATE exams SET source_mode = 'default', pdf_upload_id = NULL, free_topic = NULL")
  const { pdfUploadId: _, ...copied } = pdfConfig
  expect(await read(app, art.id)).toEqual({ ...copied, title: "Seni", examType: "tka" })
})
