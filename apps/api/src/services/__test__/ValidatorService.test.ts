import type { Question, ValidationStatus } from "@teacher-exam/shared"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import { AiGenerationError } from "../../errors"
import { mergeValidationStatus } from "../../lib/validation-status"
import type { ValidateCurriculumInput } from "../AiService"
import { validateQuestionBatch } from "../ValidatorService"

const q = (n: number, overrides: Record<string, unknown> = {}) =>
  ({
    id: `q${n}`,
    number: n,
    text: `Soal ${n}`,
    topic: "T",
    validationStatus: null,
    validationReason: null,
    _tag: "mcq_single",
    options: { a: "A", b: "B", c: "C", d: "D" },
    correct: "a",
    ...overrides
  }) as unknown as Question
const many = (count: number, topic = (_: number) => "T") =>
  Array.from({ length: count }, (_, i) => q(i + 1, { topic: topic(i) }))

async function run(questions: Array<Question>, curriculumText = "corpus", failCall = 0) {
  const calls: Array<ValidateCurriculumInput> = []
  let inFlight = 0
  let peak = 0
  const aiService = fakeAi({
    validateCurriculum: (input) =>
      Effect.gen(function*() {
        const call = calls.push(input)
        peak = Math.max(peak, ++inFlight)
        yield* Effect.sleep(5)
        inFlight--
        if (call === failCall) return yield* new AiGenerationError({ cause: "timeout" })
        return (JSON.parse(input.user) as Array<{ number: number }>).map(({ number }) => ({
          number,
          status: "valid" as const,
          reason: "ok"
        }))
      })
  })
  const exam = { subject: "IPAS", grade: 5, examType: "sas" }
  const updates = await Effect.runPromise(validateQuestionBatch({ aiService, exam, curriculumText, questions }))
  return { updates, calls, peak }
}

it("replaces an earlier AI verdict and keeps structural flags and findings", async () => {
  const { updates } = await run([
    q(1, { validationStatus: "invalid", validationReason: "Keluar topik." }),
    q(2, { validationStatus: "needs_review", validationReason: "Validasi kurikulum gagal: x" }),
    q(3, { validationStatus: "needs_review", validationReason: "LaTeX invalid" }),
    q(4, {
      validationStatus: "needs_review",
      validationReason: "Mirip.\nlama",
      qualityFindings: [{ code: "near_duplicate", message: "Mirip." }]
    })
  ])
  expect(updates.map((u) => [u.id, u.validationStatus, u.validationReason])).toEqual([
    ["q1", "valid", "ok"],
    ["q2", "valid", "ok"],
    ["q3", "needs_review", "LaTeX invalid\nok"],
    ["q4", "needs_review", "Mirip.\nok"]
  ])
})

it.each<[ValidationStatus | null, string | null, ValidationStatus, ValidationStatus, string]>([
  [null, null, "valid", "valid", "ok"],
  ["needs_review", "Flag", "valid", "needs_review", "Flag\nok"],
  ["needs_review", "Flag", "invalid", "invalid", "Flag\nok"],
  ["needs_review", "ok", "needs_review", "needs_review", "ok"]
])("merges %s (%s) with %s", (status, reason, verdict, validationStatus, validationReason) => {
  expect(mergeValidationStatus({ status, reason }, { status: verdict, reason: "ok" }))
    .toEqual({ validationStatus, validationReason })
})

it("validates in bounded parallel chunks and flags only a failed chunk", async () => {
  const { calls, peak, updates } = await run(many(22), "corpus", 2)
  expect(calls).toHaveLength(5)
  expect(peak).toBeLessThanOrEqual(3)
  expect(updates.map((u) => u.validationStatus)).toEqual([
    ...Array(5).fill("valid"),
    ...Array(5).fill("needs_review"),
    ...Array(12).fill("valid")
  ])
  expect(updates[5]?.validationReason).toContain("Validasi kurikulum gagal")
})

it("sends each chunk only its chapters, keeping PDF excerpts", async () => {
  const chapters = "## Bab 1: Energi\nisi-satu\n\n## Bab 2: Gaya\nisi-dua"
  const { calls } = await run(
    many(10, (i) => (i % 2 === 0 ? "1. Bab 1: Energi" : "Gaya")),
    `${chapters}\n\n--- Materi PDF Guru ---\n\nisi-pdf`
  )
  expect(calls.map(({ system }) => ["isi-satu", "isi-dua", "isi-pdf"].map((s) => system.includes(s))))
    .toEqual([[true, false, true], [false, true, true]])
  const unmatched = await run([q(1, { topic: "Bab 1: Energi" }), q(2, { topic: "Lain" })], chapters)
  expect(unmatched.calls[0]!.system).toContain("isi-dua")
})
