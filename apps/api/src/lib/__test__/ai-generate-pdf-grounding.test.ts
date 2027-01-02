import { Effect, Layer } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { CurriculumServiceLive } from "../../api/services/curriculum-service"
import { ObjectStorage } from "../../api/services/object-storage"
import type { AiService, GenerateRawInput } from "../../services/AiService"
import { executeGenerateExam } from "../ai-generate"
import { makeFakeQuestionShape } from "../ai-generate-mappers"
import { embedText } from "../retrieval/embed"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const PDF_ID = "22222222-2222-4222-8222-222222222222"
const QUESTIONS = JSON.stringify(Array.from({ length: 5 }, (_, i) => makeFakeQuestionShape(i + 1)))
const FACT =
  "Kristal Velanthor ditemukan Ibu Saridewi Tamaro pada tahun 2187 dan berpendar ketika suhu turun 7 derajat."
const DISTRACTOR = "Sungai Merapu mengalir melewati desa nelayan, perahu kayu bersandar di dermaga tua. "

let fixture: SqliteD1Fixture
let aiInputs: Array<GenerateRawInput>
let getObject: ReturnType<typeof vi.fn>

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  aiInputs = []
  getObject = vi.fn(() => Effect.succeed(Buffer.from("%PDF-1.7 synthetic")))
})
afterEach(() => {
  fixture.close()
  vi.unstubAllEnvs()
})

function seedUpload(pages: number, chunksPerPage: number, factPage: number, status: "ready" | "failed" = "ready") {
  fixture.store.prepare(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES (?,?,?,?,?,?)"
  ).run(PDF_ID, "teacher", "materi.pdf", 1000, "synthetic/materi.pdf", status)
  if (status !== "ready") return
  const insert = fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata,embedding) VALUES (?,?,?,?,?,?)"
  )
  let n = 0
  for (let page = 1; page <= pages; page++) {
    for (let c = 0; c < chunksPerPage; c++) {
      const isFact = page === factPage && c === chunksPerPage - 1
      const content = isFact ? FACT : `${DISTRACTOR.repeat(16)} halaman ${page} bagian ${c}`
      insert.run(
        `chunk-${String(n).padStart(4, "0")}`,
        PDF_ID,
        "teacher_pdf",
        content,
        JSON.stringify({ page, chunkIndex: c }),
        JSON.stringify(embedText(content))
      )
      n++
    }
  }
}

const ai = {
  generateRaw: (input: GenerateRawInput) =>
    Effect.sync(() => {
      aiInputs.push(input)
      return QUESTIONS
    })
} as unknown as AiService

function generate(input: Record<string, unknown>) {
  const layer = Layer.mergeAll(
    fixture.layer,
    CurriculumServiceLive,
    Layer.succeed(ObjectStorage, {
      getObject,
      requireObject: () => Effect.void,
      putObject: () => Effect.void,
      deleteObject: () => Effect.void
    } as never)
  )
  return Effect.runPromise(
    executeGenerateExam("teacher", {
      grade: 5,
      difficulty: "sedang",
      reviewMode: "fast",
      totalSoal: 5,
      pdfUploadId: PDF_ID,
      ...input
    } as never, ai).pipe(Effect.provide(layer))
  )
}

function outgoing(): string {
  const input = aiInputs[0]
  return `${input?.system ?? ""}\n${input?.user ?? ""}`
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1
}

const PDF_GURU = { sourceMode: "pdf_guru", subjectLabel: "IPA", topics: [], freeTopic: "Kristal Velanthor" }
const COMBINE = { sourceMode: "combine", subject: "matematika", topics: ["Kristal Velanthor"] }

describe.each([
  ["default settings", undefined],
  ["USE_RAG=1", "1"]
])("teacher PDF grounding with %s", (_label, useRag) => {
  beforeEach(() => {
    if (useRag !== undefined) vi.stubEnv("USE_RAG", useRag)
  })

  it("sends the PDF-only sheet's unique fact, with its page, in the provider request", async () => {
    seedUpload(3, 1, 2)
    const result = await generate(PDF_GURU)
    expect(result._tag).toBe("success")
    const prompt = outgoing()
    expect(prompt).toContain("tahun 2187")
    expect(prompt).toContain("[hal. 2]\nKristal Velanthor")
    expect(occurrences(prompt, "tahun 2187")).toBe(1)
    expect(aiInputs[0]?.pdfBytes).toBeUndefined()
    expect(getObject).not.toHaveBeenCalled()
  })

  it("sends both the curriculum and the PDF fact once for a combined sheet", async () => {
    seedUpload(3, 1, 2)
    const result = await generate(COMBINE)
    expect(result._tag).toBe("success")
    const prompt = outgoing()
    expect(prompt).toContain("KORPUS BUKU SISWA")
    expect(prompt).toContain("tahun 2187")
    expect(occurrences(prompt, "tahun 2187")).toBe(1)
    expect(occurrences(prompt, "--- Materi PDF Guru ---")).toBe(1)
    expect(aiInputs[0]?.pdfBytes).toBeUndefined()
  })

  it("retrieves a fact that only appears on page 60, past the 150th chunk", async () => {
    seedUpload(60, 4, 60)
    const result = await generate(PDF_GURU)
    expect(result._tag).toBe("success")
    const prompt = outgoing()
    expect(prompt).toContain("[hal. 60]\nKristal Velanthor")
    expect(prompt).toContain("tahun 2187")
    expect(aiInputs[0]?.pdfBytes).toBeUndefined()
  })

  it("still refuses a failed (scanned) upload in PDF-only mode without calling the AI", async () => {
    seedUpload(0, 0, 0, "failed")
    const result = await generate(PDF_GURU)
    expect(result).toEqual({ _tag: "insufficient_materi", details: "Materi PDF tidak cukup untuk topik ini." })
    expect(aiInputs).toHaveLength(0)
  })
})

it("keeps a curriculum-only sheet free of teacher PDF material", async () => {
  seedUpload(3, 1, 2)
  const result = await generate({ sourceMode: "default", subject: "matematika", topics: ["Kristal Velanthor"] })
  expect(result._tag).toBe("success")
  const prompt = outgoing()
  expect(prompt).toContain("KORPUS BUKU SISWA")
  expect(prompt).not.toContain("tahun 2187")
  expect(prompt).not.toContain("Materi PDF Guru")
})

function seedShortUpload(owner: string, content: string) {
  fixture.store.prepare(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES (?,?,?,?,?,'ready')"
  ).run(PDF_ID, owner, "materi.pdf", 1000, "synthetic/materi.pdf")
  fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata,embedding) VALUES (?,?,?,?,?,?)"
  ).run("short-0", PDF_ID, "teacher_pdf", content, JSON.stringify({ page: 1 }), JSON.stringify(embedText(content)))
}

it("hides another teacher's PDF in PDF-only mode exactly as before, without calling the AI", async () => {
  seedShortUpload("other", FACT)
  const result = await generate(PDF_GURU)
  expect(result).toEqual({ _tag: "validation_error", details: "PDF tidak ditemukan." })
  expect(aiInputs).toHaveLength(0)
})

it("attaches a thin PDF once instead of also pasting its text into the prompt", async () => {
  const thin = "Kristal Velanthor berpendar pada tahun 2187 di lembah."
  seedShortUpload("teacher", thin)
  const result = await generate(PDF_GURU)
  expect(result._tag).toBe("success")
  expect(aiInputs[0]?.pdfBytes?.toString()).toBe("%PDF-1.7 synthetic")
  expect(outgoing()).not.toContain("tahun 2187")
})

it("sends the PDF once when the teacher asks to include its pages", async () => {
  seedUpload(3, 1, 2)
  const result = await generate({ ...PDF_GURU, includePdfImages: true })
  expect(result._tag).toBe("success")
  expect(aiInputs[0]?.pdfBytes).toBeDefined()
  expect(outgoing()).not.toContain("tahun 2187")
})

it("does not paste excerpts into a combined sheet when the teacher attaches the PDF", async () => {
  seedUpload(3, 1, 2)
  const result = await generate({ ...COMBINE, includePdfImages: true })
  expect(result._tag).toBe("success")
  expect(aiInputs[0]?.pdfBytes).toBeDefined()
  expect(outgoing()).not.toContain("tahun 2187")
})

it("sends only the relevant textbook passages for a custom topic by default", async () => {
  const result = await generate({ sourceMode: "default", subject: "ipas", grade: 4, topics: ["Kutub magnet"] })
  expect(result._tag).toBe("success")
  expect(outgoing()).toContain("## Bab 2: Gaya di Sekitar Kita")
  expect(outgoing()).not.toContain("## Bab 7:")
})

it("sizes the PDF excerpts to the number of questions", async () => {
  seedUpload(60, 1, 60)
  await generate(PDF_GURU)
  expect(occurrences(outgoing(), "[hal. ")).toBe(8)
})
