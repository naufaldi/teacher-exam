import { Effect, Layer } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { CurriculumServiceLive } from "../../api/services/curriculum-service"
import { ObjectStorage, ObjectStorageError } from "../../api/services/object-storage"
import type { AiService, GenerateRawInput } from "../../services/AiService"
import { executeGenerateExam } from "../ai-generate"
import { makeFakeQuestionShape } from "../ai-generate-mappers"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const PDF_ID = "11111111-1111-4111-8111-111111111111"
const PDF = Buffer.from("%PDF-1.7 synthetic teacher material")
const QUESTIONS = JSON.stringify(Array.from({ length: 5 }, (_, i) => makeFakeQuestionShape(i + 1)))

let fixture: SqliteD1Fixture
let getObject: ReturnType<typeof vi.fn>
let requireObject: ReturnType<typeof vi.fn>
let aiInputs: Array<GenerateRawInput>

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  getObject = vi.fn(() => Effect.succeed(Buffer.from(PDF)))
  requireObject = vi.fn(() => Effect.void)
  aiInputs = []
})
afterEach(() => {
  fixture.close()
  vi.unstubAllEnvs()
})

function seedPdf(status: "ready" | "processing", owner = "teacher") {
  fixture.store.prepare(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES (?,?,?,?,?,?)"
  ).run(PDF_ID, owner, "materi.pdf", PDF.length, "synthetic/materi.pdf", status)
  const insert = fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,?,?,'{}')"
  )
  for (let i = 0; i < 4; i++) {
    insert.run(
      "chunk-" + i,
      PDF_ID,
      "teacher_pdf",
      "Pecahan senilai dan pecahan desimal, bagian " + i + ". ".repeat(20)
    )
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
      requireObject,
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
      topics: ["Pecahan"],
      pdfUploadId: PDF_ID,
      ...input
    } as never, ai).pipe(Effect.provide(layer))
  )
}

it("combines the corpus with a ready teacher PDF without downloading the unattached file", async () => {
  seedPdf("ready")
  const result = await generate({ sourceMode: "combine", subject: "matematika" })
  expect(result._tag).toBe("success")
  expect(aiInputs).toHaveLength(1)
  expect(aiInputs[0]?.pdfBytes).toBeUndefined()
  expect(getObject).not.toHaveBeenCalled()
})

it("grounds a PDF-only sheet on retrieved text without downloading the file", async () => {
  seedPdf("ready")
  const result = await generate({ sourceMode: "pdf_guru", subjectLabel: "Matematika", freeTopic: "pecahan senilai" })
  expect(result._tag).toBe("success")
  expect(aiInputs[0]?.user).toBeDefined()
  expect(aiInputs[0]?.pdfBytes).toBeUndefined()
  expect(getObject).not.toHaveBeenCalled()
})

it("attaches the downloaded PDF when the teacher asks to include its pages", async () => {
  seedPdf("ready")
  const result = await generate({
    sourceMode: "pdf_guru",
    subjectLabel: "Matematika",
    freeTopic: "pecahan senilai",
    includePdfImages: true
  })
  expect(result._tag).toBe("success")
  expect(getObject).toHaveBeenCalledTimes(1)
  expect(aiInputs[0]?.pdfBytes?.toString()).toBe("%PDF-1.7 synthetic teacher material")
})

it("still refuses a PDF that is processing, before any download or AI call", async () => {
  seedPdf("processing")
  const result = await generate({ sourceMode: "combine", subject: "matematika" })
  expect(result).toEqual({ _tag: "conflict_error", details: "PDF masih diproses." })
  expect(getObject).not.toHaveBeenCalled()
  expect(aiInputs).toHaveLength(0)
})

it("still hides another teacher's PDF", async () => {
  seedPdf("ready", "other")
  const result = await generate({ sourceMode: "combine", subject: "matematika" })
  expect(result).toEqual({ _tag: "validation_error", details: "PDF tidak ditemukan." })
  expect(getObject).not.toHaveBeenCalled()
  expect(aiInputs).toHaveLength(0)
})

it("still fails when a ready PDF's stored file is gone, without downloading it", async () => {
  seedPdf("ready")
  getObject.mockReturnValue(Effect.fail(new ObjectStorageError({ message: "Object not found: synthetic/materi.pdf" })))
  requireObject.mockReturnValue(
    Effect.fail(new ObjectStorageError({ message: "Object not found: synthetic/materi.pdf" }))
  )
  const result = await generate({ sourceMode: "combine", subject: "matematika" })
  expect(result).toEqual({ _tag: "database_error", message: "Gagal memuat PDF." })
  expect(aiInputs).toHaveLength(0)
  expect(getObject).not.toHaveBeenCalled()
})
