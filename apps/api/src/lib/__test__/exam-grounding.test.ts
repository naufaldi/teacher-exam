import { Effect, Layer } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeQuestion } from "../../__test__/fake-exam-ai"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { TestCurriculumLayer } from "../../api/services/curriculum-service"
import { buildHttpApiTestApp } from "../../routes/__test__/http-api-setup"
import type { AiService, GenerateInput, ValidateCurriculumInput } from "../../services/AiService"
import { resolveExamGrounding } from "../exam-grounding"
import { embedText } from "../retrieval/embed"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

const FACT = "Kristal Velanthor ditemukan Ibu Saridewi Tamaro pada tahun 2187 dan berpendar ketika suhu turun."
const CORPUS = "## Bab 1: Energi\nisi energi\n\n## Bab 2: Gaya\nisi gaya"
const exam = {
  userId: "teacher",
  subject: null,
  grade: 5,
  topics: ["Kristal Velanthor"],
  sourceMode: "pdf_guru",
  pdfUploadId: "pdf",
  freeTopic: "Kristal Velanthor"
} as const
const combined = {
  ...exam,
  subject: "ipas",
  sourceMode: "combine",
  topics: ["Bab 1: Energi"],
  freeTopic: null
} as const

let fixture: SqliteD1Fixture
beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  fixture.store.exec(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES ('pdf','teacher','m.pdf',10,'k','ready')"
  )
  fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata,embedding) VALUES ('c','pdf','teacher_pdf',?,?,?)"
  )
    .run(FACT, JSON.stringify({ page: 4 }), JSON.stringify(embedText(FACT)))
})
afterEach(() => fixture.close())

const resolve = (source: Record<string, unknown>) =>
  Effect.runPromise(
    resolveExamGrounding(source as never).pipe(
      Effect.provide(Layer.mergeAll(fixture.layer, TestCurriculumLayer(CORPUS)))
    )
  )
const deletePdf = () => fixture.store.exec("UPDATE pdf_uploads SET deleted_at = 5")

it("rebuilds grounding for each source mode", async () => {
  expect(await resolve(exam)).toEqual({ mode: "pdf_guru", material: `[hal. 4]\n${FACT}` })
  const both = await resolve(combined)
  expect(both.mode).toBe("combine")
  expect(both.material).toContain("isi energi")
  expect(both.material).not.toContain("isi gaya")
  expect(both.material).toContain(`--- Materi PDF Guru ---\n\n[hal. 4]\n${FACT}`)
  expect((await resolve({ ...combined, sourceMode: "default", pdfUploadId: null })).mode).toBe("default")
})

it("falls back to the topic or the corpus when the PDF is gone or foreign", async () => {
  expect(await resolve({ ...exam, userId: "other" })).toEqual({ mode: "topic", material: "Kristal Velanthor" })
  deletePdf()
  expect(await resolve(exam)).toEqual({ mode: "topic", material: "Kristal Velanthor" })
  expect(await resolve({ ...exam, pdfUploadId: null })).toEqual({ mode: "topic", material: "Kristal Velanthor" })
  expect(await resolve(combined)).toEqual({ mode: "default", material: "## Bab 1: Energi\nisi energi" })
})

it("grounds replacement, validation and duplicates in the stored PDF", async ({ onTestFinished }) => {
  fixture.store.exec(`
    INSERT INTO exams (id, user_id, title, subject_label, grade, difficulty, topics, source_mode, pdf_upload_id, free_topic, updated_at)
    VALUES ('e', 'teacher', 'Ujian', 'IPA', 5, 'sedang', '["Kristal Velanthor"]', 'pdf_guru', 'pdf', 'Kristal Velanthor', 1);
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, topic)
    VALUES ('q', 'e', 1, 'Asli', 'a', 'b', 'c', 'd', 'a', 'Kristal Velanthor');
  `)
  const systems: Array<string> = []
  const aiService = {
    generate: (input: GenerateInput) => {
      systems.push(input.system)
      return Effect.succeed([{
        ...fakeQuestion({ nomor: 1, jenis: "mcq_single", kesulitan: "sedang", topik: "x" }, 1),
        text: "Siapa yang menemukan Kristal Velanthor?"
      }])
    },
    validateCurriculum: (input: ValidateCurriculumInput) => {
      systems.push(input.system)
      return Effect.succeed([{ number: 1, status: "valid", reason: "ok" }])
    }
  } as unknown as AiService
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer, aiService })
  onTestFinished(() => app.dispose())
  const res = await app.request("/api/questions/q/regenerate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  })
  expect(await res.json()).toMatchObject({ sourcePage: 4 })
  expect((await app.request("/api/exams/e/validate-curriculum", { method: "POST" })).status).toBe(200)
  const copy = await (await app.request("/api/exams/e/duplicate", { method: "POST" })).json()
  await app.request(`/api/exams/${copy.id}/validate-curriculum`, { method: "POST" })
  expect(systems).toHaveLength(3)
  for (const system of systems) {
    expect(system).toContain("KUTIPAN PDF MATERI GURU")
    expect(system).toContain("tahun 2187")
  }
})

it("retrieves passages for custom topics", async () => {
  const filler = "Pembahasan umum tentang kegiatan belajar di sekolah bersama teman. ".repeat(400)
  const book = `## Bab 1: Energi\n${filler}\n\n${FACT}\n\n${filler}\n\n## Bab 2: Gaya\n${filler} penutupgaya`
  const resolveIn = (source: Record<string, unknown>) =>
    Effect.runPromise(
      resolveExamGrounding(source as never).pipe(
        Effect.provide(Layer.mergeAll(fixture.layer, TestCurriculumLayer(book)))
      )
    )
  const custom = { ...combined, sourceMode: "default", pdfUploadId: null, topics: ["Kristal Velanthor"] }
  const { material } = await resolveIn(custom)
  expect(material).toContain("Saridewi")
  expect(material).not.toContain("penutupgaya")
})

it("falls back to the corpus when PDF chunks cannot be read", async () => {
  fixture.store.exec("DROP TABLE document_chunks")
  expect(await resolve(combined)).toEqual({ mode: "default", material: "## Bab 1: Energi\nisi energi" })
  await expect(resolve(exam)).rejects.toThrow()
})
