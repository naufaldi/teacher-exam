import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

let fixture: SqliteD1Fixture
let app: ReturnType<typeof buildHttpApiTestApp>

function addQuestions(examId: string, types: ReadonlyArray<string>) {
  const insert = fixture.store.prepare(
    "INSERT INTO questions (id, exam_id, number, text, type, option_a, option_b, option_c, option_d, correct_answer) VALUES (?, ?, ?, 'Soal?', ?, 'A', 'B', 'C', 'D', 'a')"
  )
  types.forEach((type, index) => insert.run(`${examId}-${index}`, examId, index + 1, type))
}

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  fixture.store.exec(`
    INSERT INTO pdf_uploads (id, user_id, file_name, file_size, storage_key, status)
      VALUES ('pdf-1', 'teacher', 'materi.pdf', 10, 'k1', 'ready');
    INSERT INTO exams (id, user_id, title, subject, grade, difficulty, topics, review_mode, exam_type, class_context)
      VALUES ('e1', 'teacher', 'UTS IPAS', 'ipas', 5, 'sulit', '["Bab 1: Cahaya"]', 'slow', 'sts', 'Fokus eksperimen'),
             ('theirs', 'other', 'Milik lain', 'ipas', 5, 'sulit', '["Bab 1: Cahaya"]', 'slow', 'sts', NULL);
    INSERT INTO exams (id, user_id, title, subject_label, grade, difficulty, topics, exam_type, source_mode, pdf_upload_id, free_topic, status, is_public, public_share_slug, published_at)
      VALUES ('e2', 'teacher', 'Seni', 'Seni Budaya', 4, 'mudah', '["Alat musik tradisional"]', 'TKA', 'pdf_guru', 'pdf-1', 'Alat musik tradisional', 'final', 1, 'slug-2', 1000);
  `)
  app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
})

afterEach(async () => {
  await app.dispose()
  fixture.close()
})

const read = (id: string) => app.request(`/api/exams/${id}/generate-config`)

describe("GET /api/exams/:id/generate-config", () => {
  it("returns the stored settings with total and composition from the questions", async () => {
    addQuestions("e1", ["mcq_single", "mcq_single", "mcq_single", "mcq_multi", "mcq_multi", "true_false"])
    const res = await read("e1")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      title: "UTS IPAS",
      sourceMode: "default",
      subject: "ipas",
      grade: 5,
      difficulty: "sulit",
      topics: ["Bab 1: Cahaya"],
      reviewMode: "slow",
      examType: "sts",
      classContext: "Fokus eksperimen",
      totalSoal: 6,
      composition: { mcqSingle: 3, mcqMulti: 2, trueFalse: 1 }
    })
  })

  it("returns PDF source settings and omits a count Generate cannot use", async () => {
    addQuestions("e2", ["mcq_single", "mcq_single"])
    expect(await (await read("e2")).json()).toEqual({
      title: "Seni",
      sourceMode: "pdf_guru",
      subjectLabel: "Seni Budaya",
      grade: 4,
      difficulty: "mudah",
      topics: ["Alat musik tradisional"],
      freeTopic: "Alat musik tradisional",
      pdfUploadId: "pdf-1",
      reviewMode: "fast",
      examType: "tka"
    })
  })

  it("treats a copied custom-subject sheet as a PDF setup", async () => {
    fixture.store.exec(
      "UPDATE exams SET source_mode = 'default', pdf_upload_id = NULL, free_topic = NULL WHERE id = 'e2'"
    )
    expect(await (await read("e2")).json()).toMatchObject({
      sourceMode: "pdf_guru",
      subjectLabel: "Seni Budaya",
      freeTopic: "Alat musik tradisional"
    })
  })

  it("hides the settings from other teachers and anonymous callers", async () => {
    expect((await read("theirs")).status).toBe(404)
    expect((await read("missing")).status).toBe(404)
    const anonymous = buildHttpApiTestApp({ authenticated: false, dbLayer: fixture.layer })
    expect((await anonymous.request("/api/exams/e1/generate-config")).status).toBe(401)
    await anonymous.dispose()
  })

  it("keeps source settings out of the public exam", async () => {
    const res = await app.request("/api/public/exams/slug-2")
    expect(res.status).toBe(200)
    const body = await res.json() as Record<string, unknown>
    expect(body).not.toHaveProperty("pdfUploadId")
    expect(body).not.toHaveProperty("freeTopic")
    expect(body).not.toHaveProperty("sourceMode")
  })
})

it("round-trips PDF settings through template create and apply", async () => {
  const config = {
    sourceMode: "pdf_guru",
    subjectLabel: "Seni Budaya",
    grade: 4,
    difficulty: "mudah",
    topics: ["Alat musik tradisional"],
    freeTopic: "Alat musik tradisional",
    pdfUploadId: "pdf-1",
    reviewMode: "fast"
  }
  const created = await app.request("/api/templates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Seni", config })
  })
  expect(created.status).toBe(201)
  const { id } = await created.json() as { id: string }
  const applied = await app.request(`/api/templates/${id}/apply`, { method: "POST" })
  expect(await applied.json()).toEqual({ ...config, templateId: id })
})
