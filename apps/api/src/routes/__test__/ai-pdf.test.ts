import { documentChunks, exams } from "@teacher-exam/db/schema"
import { Effect } from "effect"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, expect, it, vi } from "vitest"
import { fakeQuestion } from "../../__test__/fake-exam-ai"
import type { TestApp, TestAppOptions } from "../../__test__/sqlite-test-app"
import { CurriculumServiceLive, TestCurriculumLayer } from "../../api/services/curriculum-service"
import { resolveExamGrounding } from "../../lib/exam-grounding"
import { embedText } from "../../lib/retrieval/embed"
import { generationApp } from "./ai-test-kit"

const uploads = mkdtempSync(join(tmpdir(), "ai-pdf-"))
writeFileSync(join(uploads, "materi.pdf"), "%PDF-1.7 synthetic")
vi.stubEnv("UPLOAD_DIR", uploads)
afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(uploads, { recursive: true, force: true })
})

const FACT =
  "Kristal Velanthor ditemukan Ibu Saridewi Tamaro pada tahun 2187 dan berpendar ketika suhu turun 7 derajat."
const FILLER = "Sungai Merapu mengalir melewati desa nelayan, perahu kayu bersandar di dermaga tua. ".repeat(16)
const CORPUS = "## Bab 1: Energi\nisi energi\n\n## Bab 2: Gaya\nisi gaya"
const base = { pdfUploadId: "pdf", totalSoal: 5, difficulty: "sedang", topics: ["Kristal Velanthor"] }
const PDF_ONLY = {
  ...base,
  sourceMode: "pdf_guru",
  subject: undefined,
  subjectLabel: " IPA ",
  freeTopic: " Kristal Velanthor "
}
const COMBINE = { ...base, sourceMode: "combine", subject: "matematika" }
const count = (text: string, needle: string) => text.split(needle).length - 1

type Upload = Parameters<TestApp["seed"]["pdfUpload"]>[0]
function seedPdf(app: TestApp, chunks: Array<[page: number, content: string]>, upload: Upload = {}) {
  app.seed.pdfUpload({ id: "pdf", storageKey: "materi.pdf", ...upload })
  const rows = chunks.map(([page, content], i) => ({
    id: `chunk-${String(i).padStart(4, "0")}`,
    docId: "pdf",
    source: "teacher_pdf" as const,
    content,
    metadata: { page, chunkIndex: i },
    embedding: [...embedText(content)]
  }))
  for (let i = 0; i < rows.length; i += 50) app.db.insert(documentChunks).values(rows.slice(i, i + 50)).run()
}
const pages = (total: number, perPage: number, factPage: number) =>
  Array.from({ length: total * perPage }, (_, i): [number, string] => {
    const page = Math.floor(i / perPage) + 1
    return [page, page === factPage && i % perPage === perPage - 1 ? FACT : `${FILLER} halaman ${page} bagian ${i}`]
  })
const pdfApp = (options: TestAppOptions = {}) =>
  generationApp(undefined, { curriculumLayer: CurriculumServiceLive, ...options })

it("grounds a PDF-only sheet in excerpts and stores the free-text subject", async () => {
  const app = pdfApp({ driver: "d1" })
  seedPdf(app, pages(3, 1, 2))
  const { body, status } = await app.generate(PDF_ONLY)
  expect(status).toBe(201)
  expect(body).toMatchObject({ subject: null, subjectLabel: "IPA" })
  expect(app.db.select().from(exams).get()).toMatchObject({
    subject: null,
    subjectLabel: "IPA",
    sourceMode: "pdf_guru",
    pdfUploadId: "pdf",
    freeTopic: "Kristal Velanthor"
  })
  expect(app.params().mata_pelajaran).toBe("IPA")
  expect(app.prompt()).toContain("[hal. 2]\nKristal Velanthor")
  expect(count(app.prompt(), "tahun 2187")).toBe(1)
  expect(app.calls[0]!.pdfBytes).toBeUndefined()
})

it("adds PDF facts once to a combined sheet and never to a curriculum-only one", async () => {
  const app = pdfApp()
  seedPdf(app, pages(3, 1, 2))
  expect((await app.generate(COMBINE)).status).toBe(201)
  expect(app.prompt()).toContain("KORPUS BUKU SISWA")
  expect(count(app.prompt(), "tahun 2187")).toBe(1)
  expect(count(app.prompt(), "--- Materi PDF Guru ---")).toBe(1)
  expect(app.calls[0]!.pdfBytes).toBeUndefined()

  const plain = await app.generate({ ...COMBINE, sourceMode: "default" })
  expect(app.row("SELECT pdf_upload_id AS id FROM exams WHERE id = ?", plain.body.id)).toEqual({ id: null })
  expect(app.prompt(1)).toContain("KORPUS BUKU SISWA")
  expect(app.prompt(1)).not.toMatch(/tahun 2187|Materi PDF Guru/)

  await app.generate({ subject: "ipas", grade: 4, topics: ["Kutub magnet"], totalSoal: 5 })
  expect(app.prompt(2)).toContain("## Bab 2: Gaya di Sekitar Kita")
  expect(app.prompt(2)).not.toContain("## Bab 7:")
})

it("finds a fact past the 150th chunk and sizes excerpts to the question count", async () => {
  const app = pdfApp()
  seedPdf(app, pages(60, 4, 60))
  await app.generate(PDF_ONLY)
  expect(app.prompt()).toContain("[hal. 60]\nKristal Velanthor")
  expect(count(app.prompt(), "[hal. ")).toBe(8)
})

it.each([
  ["a thin PDF", PDF_ONLY, [[1, "Kristal Velanthor berpendar pada tahun 2187 di lembah."]]],
  ["a PDF-only sheet with images", { ...PDF_ONLY, includePdfImages: true }, pages(3, 1, 2)],
  ["a combined sheet with images", { ...COMBINE, includePdfImages: true }, pages(3, 1, 2)]
] as Array<[string, Record<string, unknown>, Array<[number, string]>]>)(
  "attaches the file instead of excerpts for %s",
  async (_, input, chunks) => {
    const app = pdfApp()
    seedPdf(app, chunks)
    expect((await app.generate(input)).status).toBe(201)
    expect(app.calls[0]!.pdfBytes?.toString()).toBe("%PDF-1.7 synthetic")
    expect(app.prompt()).not.toContain("tahun 2187")
  }
)

const hidden = { status: 400, body: { _tag: "ApiValidationError400", details: "PDF tidak ditemukan." } }
const unreadable = { status: 500, body: { _tag: "ApiDatabaseError", error: "Gagal memuat PDF." } }
it.each([
  ["another teacher's PDF", PDF_ONLY, { userId: "other" }, hidden],
  ["another teacher's PDF in combine mode", COMBINE, { userId: "other" }, hidden],
  ["a processing PDF", COMBINE, { status: "processing" }, {
    status: 409,
    body: { _tag: "ApiConflict", error: "PDF masih diproses." }
  }],
  ["a PDF whose file is gone", COMBINE, { storageKey: "gone.pdf" }, unreadable],
  ["an attached PDF whose file is gone", { ...COMBINE, includePdfImages: true }, { storageKey: "gone.pdf" }, unreadable]
] as Array<[string, Record<string, unknown>, Upload, unknown]>)(
  "refuses %s without calling the AI",
  async (_, input, upload, expected) => {
    const app = pdfApp()
    seedPdf(app, [[1, FACT]], upload)
    const before = app.rows("SELECT * FROM pdf_uploads")
    expect(await app.generate(input)).toMatchObject(expected as object)
    expect(app.calls).toHaveLength(0)
    expect(app.rows("SELECT id FROM exams")).toEqual([])
    expect(app.rows("SELECT * FROM pdf_uploads")).toEqual(before)
  }
)

it("refuses a scanned PDF and reports unreadable chunks", async () => {
  const app = pdfApp()
  seedPdf(app, [], { status: "failed" })
  expect(await app.generate(PDF_ONLY)).toMatchObject({
    status: 422,
    body: {
      _tag: "ApiValidationError422",
      code: "VALIDATION_ERROR",
      details: "Materi PDF tidak cukup untuk topik ini."
    }
  })
  app.store.exec("DROP TABLE document_chunks")
  expect(await app.generate(PDF_ONLY)).toMatchObject({ status: 500, body: { error: "Retrieval failed" } })
  expect(app.calls).toHaveLength(0)
})

const stored = {
  userId: "teacher",
  subject: null,
  grade: 5,
  topics: ["Kristal Velanthor"],
  sourceMode: "pdf_guru",
  pdfUploadId: "pdf",
  freeTopic: "Kristal Velanthor"
} as const
const combined = { ...stored, subject: "ipas", sourceMode: "combine", topics: ["Bab 1: Energi"], freeTopic: null }
function groundingApp(options: TestAppOptions = {}) {
  const app = pdfApp({ curriculumLayer: TestCurriculumLayer(CORPUS), ...options })
  seedPdf(app, [[4, FACT]])
  const resolve = (exam: Record<string, unknown>, corpus = CORPUS, focus?: string) =>
    app.run(resolveExamGrounding(exam as never, { focus }).pipe(Effect.provide(TestCurriculumLayer(corpus))))
  return { app, resolve }
}

it("rebuilds grounding for stored exams and falls back when the PDF is unusable", async () => {
  const { app, resolve } = groundingApp()
  const topicOnly = { mode: "topic", material: "Kristal Velanthor" }
  const corpusOnly = { mode: "default", material: "## Bab 1: Energi\nisi energi" }
  expect(await resolve(stored)).toEqual({ mode: "pdf_guru", material: `[hal. 4]\n${FACT}` })
  expect((await resolve(stored, CORPUS, "Kristal Velanthor")).mode).toBe("pdf_guru")
  const both = await resolve(combined)
  expect(both.mode).toBe("combine")
  expect(both.material).toContain("isi energi")
  expect(both.material).not.toContain("isi gaya")
  expect(both.material).toContain(`--- Materi PDF Guru ---\n\n[hal. 4]\n${FACT}`)
  expect(await resolve({ ...combined, sourceMode: "default", pdfUploadId: null })).toEqual(corpusOnly)

  const filler = "Pembahasan umum tentang kegiatan belajar di sekolah bersama teman. ".repeat(400)
  const book = `## Bab 1: Energi\n${filler}\n\n${FACT}\n\n${filler}\n\n## Bab 2: Gaya\n${filler} penutupgaya`
  const custom = { ...combined, sourceMode: "default", pdfUploadId: null, topics: stored.topics }
  const { material } = await resolve(custom, book)
  expect(material).toContain("Saridewi")
  expect(material).not.toContain("penutupgaya")

  expect(await resolve({ ...stored, userId: "other" })).toEqual(topicOnly)
  expect(await resolve({ ...stored, pdfUploadId: null })).toEqual(topicOnly)
  app.store.exec("UPDATE pdf_uploads SET deleted_at = 5")
  expect(await resolve(stored)).toEqual(topicOnly)
  expect(await resolve(combined)).toEqual(corpusOnly)

  app.store.exec("UPDATE pdf_uploads SET deleted_at = NULL; DELETE FROM document_chunks")
  expect(await resolve(stored)).toEqual(topicOnly)
  app.store.exec("DROP TABLE document_chunks")
  expect(await resolve(combined)).toEqual(corpusOnly)
  await expect(resolve(stored)).rejects.toThrow()
})

it("grounds replacement, validation and duplicates in the stored PDF", async () => {
  const systems: Array<string> = []
  const replacement = fakeQuestion({ nomor: 1, jenis: "mcq_single", kesulitan: "sedang", topik: "x" }, 1)
  const { app } = groundingApp({
    ai: {
      generate: ({ system }) => {
        systems.push(system)
        return Effect.succeed([{ ...replacement, text: "Siapa yang menemukan Kristal Velanthor?" }])
      },
      validateCurriculum: ({ system }) => {
        systems.push(system)
        return Effect.succeed([{ number: 1, status: "valid", reason: "ok" }])
      }
    }
  })
  const exam = app.seed.exam({ ...stored, topics: [...stored.topics], subjectLabel: "IPA", difficulty: "sedang" })
  const q = app.seed.question({ examId: exam.id, text: "Asli", topic: "Kristal Velanthor", status: "pending" })
  expect((await app.post(`/questions/${q.id}/regenerate`, {})).body).toMatchObject({ sourcePage: 4 })
  expect((await app.post(`/exams/${exam.id}/validate-curriculum`)).status).toBe(200)
  const copy = await app.post(`/exams/${exam.id}/duplicate`)
  await app.post(`/exams/${copy.body.id}/validate-curriculum`)
  expect(systems).toHaveLength(3)
  for (const system of systems) expect(system).toMatch(/KUTIPAN PDF MATERI GURU[\s\S]*tahun 2187/)
})
