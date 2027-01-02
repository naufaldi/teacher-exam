import type { Question, ValidationStatus } from "@teacher-exam/shared"
import { Effect } from "effect"
import { expect, it } from "vitest"
import type { AiService, ValidateCurriculumInput } from "../AiService"
import { validateQuestionBatch } from "../ValidatorService"

const q = (n: number, overrides: Record<string, unknown> = {}) =>
  ({
    id: `q${n}`,
    examId: "e",
    number: n,
    text: `Soal ${n}`,
    topic: "T",
    difficulty: "sedang",
    status: "pending",
    validationStatus: null,
    validationReason: null,
    createdAt: "",
    _tag: "mcq_single",
    options: { a: "A", b: "B", c: "C", d: "D" },
    correct: "a",
    ...overrides
  }) as unknown as Question

async function run(questions: Array<Question>, curriculumText = "corpus", status: ValidationStatus = "valid") {
  const calls: Array<ValidateCurriculumInput> = []
  const aiService = {
    validateCurriculum: (input: ValidateCurriculumInput) => {
      calls.push(input)
      return Effect.succeed(
        (JSON.parse(input.user) as Array<{ number: number }>).map(({ number }) => ({ number, status, reason: "ok" }))
      )
    }
  } as unknown as AiService
  const updates = await Effect.runPromise(validateQuestionBatch({
    aiService,
    exam: { subject: "IPAS", grade: 5, examType: "sas" },
    curriculumText,
    questions
  }))
  return { updates, calls }
}

it("replaces an earlier AI verdict and keeps stored findings", async () => {
  const { updates } = await run([
    q(1, { validationStatus: "invalid", validationReason: "Keluar topik." }),
    q(2, { validationStatus: "needs_review", validationReason: "Validasi kurikulum gagal: x" }),
    q(3, {
      validationStatus: "needs_review",
      validationReason: "Mirip.\nlama",
      qualityFindings: [{ code: "near_duplicate", message: "Mirip." }]
    })
  ])
  expect(updates.map((u) => [u.validationStatus, u.validationReason])).toEqual([
    ["valid", "ok"],
    ["valid", "ok"],
    ["needs_review", "Mirip.\nok"]
  ])
})

it("sends each chunk only its chapters, keeping PDF excerpts", async () => {
  const corpus = "## Bab 1: Energi\nisi-satu\n\n## Bab 2: Gaya\nisi-dua\n\n--- Materi PDF Guru ---\n\nisi-pdf"
  const questions = Array.from({ length: 10 }, (_, i) => q(i + 1, { topic: i % 2 === 0 ? "1. Bab 1: Energi" : "Gaya" }))
  const { calls, updates } = await run(questions, corpus)
  expect(updates).toHaveLength(10)
  expect(calls).toHaveLength(2)
  expect(calls[0]!.system).toContain("isi-satu")
  expect(calls[0]!.system).not.toContain("isi-dua")
  expect(calls[1]!.system).toContain("isi-dua")
  expect(calls[1]!.system).not.toContain("isi-satu")
  for (const call of calls) expect(call.system).toContain("isi-pdf")
})

it("sends all material when a topic cannot be matched", async () => {
  const { calls } = await run(
    [q(1, { topic: "Bab 1: Energi" }), q(2, { topic: "Lain" })],
    "## Bab 1: Energi\nisi-satu\n\n## Bab 2: Gaya\nisi-dua"
  )
  expect(calls[0]!.system).toContain("isi-dua")
})
