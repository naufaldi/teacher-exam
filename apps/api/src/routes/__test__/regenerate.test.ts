import type { GeneratedQuestion, QuestionType } from "@teacher-exam/shared"
import { Effect } from "effect"
import { expect, it, vi } from "vitest"
import { fakeAi, fakeQuestion } from "../../__test__/fake-exam-ai"
import type { TestAppOptions } from "../../__test__/sqlite-test-app"
import { TestCurriculumFailingLayer } from "../../api/services/curriculum-service"
import { AiGenerationError } from "../../errors"
import { aiTimeoutError } from "../../lib/effect-ai/errors"
import { AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import { createFakeModelLayersFromText } from "../../lib/effect-ai/test-utils"
import { type AiService, createAiService, type GenerateInput } from "../../services/AiService"
import { dbError, examApp, expectError, svg, tfRow } from "./exam-fixtures"

const reply = (jenis: QuestionType = "mcq_single", seed = 7) =>
  fakeQuestion({ nomor: 1, jenis, kesulitan: "sulit", topik: "Lain" }, seed)
const aiError = (error = "Soal pengganti gagal dibuat. Coba lagi sebentar lagi.") => ({
  _tag: "ApiAiError",
  error,
  code: "AI_ERROR"
})

function setup(exam: object = {}, question: object = {}, opts: TestAppOptions = {}) {
  const calls: Array<GenerateInput> = []
  let next: ReturnType<AiService["generate"]> = Effect.succeed([reply()])
  const validateCurriculum = vi.fn(() => Effect.succeed([]))
  const generate = (input: GenerateInput) => {
    calls.push(input)
    return next
  }
  const app = examApp({ driver: "d1", aiService: fakeAi({ generate, validateCurriculum }), ...opts })
  app.seed.exam({
    id: "e",
    subject: "ipas",
    difficulty: "campuran",
    topics: ["Energi"],
    examType: "sas",
    classContext: "Suka bola",
    reviewMode: "slow",
    ...exam
  })
  app.seed.question({ id: "q", examId: "e", text: "Soal asli", topic: "Energi", difficulty: "sedang", ...question })
  return {
    app,
    calls,
    validateCurriculum,
    answer: (...questions: Array<GeneratedQuestion>) => (next = Effect.succeed(questions)),
    fail: (error: AiGenerationError) => (next = Effect.fail(error)),
    sent: () => JSON.parse(calls.at(-1)!.user),
    regenerate: (body: object = {}) => app.post("/questions/q/regenerate", body),
    undo: () => app.post("/questions/q/undo-regenerate"),
    patch: (body: object) => app.patch("/questions/q", body),
    row: () => app.row("SELECT * FROM questions WHERE id = 'q'")
  }
}

it("keeps the original type, topic and difficulty and leaves validation to the teacher", async () => {
  const t = setup({}, tfRow)
  t.answer(reply("true_false"))
  expect(await t.regenerate({ hint: "fokus ke sila ke-3" })).toMatchObject({
    status: 200,
    body: {
      id: "q",
      _tag: "true_false",
      topic: "Energi",
      difficulty: "sedang",
      cognitiveLevel: "C2",
      status: "pending",
      validationStatus: null
    }
  })
  expect(t.sent()).toMatchObject({
    jenis_soal: "true_false",
    jenis_lembar: "sas",
    konteks_guru: "Suka bola",
    soal_asal: { text: "Soal asli" }
  })
  expect(t.calls[0]).toMatchObject({ operation: "regenerate", figures: false })
  expect(t.calls[0]!.user).toContain("fokus ke sila ke-3")
  expect(t.validateCurriculum).not.toHaveBeenCalled()

  t.answer(reply("mcq_multi"))
  expect((await t.regenerate({ type: "mcq_multi", direction: "easier" })).body).toMatchObject({
    _tag: "mcq_multi",
    correct: ["a", "c"],
    difficulty: "mudah"
  })
  expect(t.sent().kesulitan).toBe("mudah")
})

it("fills a placeholder with its intended type and no undo", async () => {
  const t = setup({}, { payload: { generationFailed: true, intendedType: "true_false" } })
  for (let n = 2; n < 20; n++) {
    t.app.seed.question({ examId: "e", number: n, text: `Saudara ${n}`, topic: n === 19 ? "Energi" : "Gaya" })
  }
  t.answer(reply("true_false"))
  expect((await t.regenerate()).body._tag).toBe("true_false")
  expect(t.sent().soal_asal).toBeUndefined()
  expect(t.sent().hindari_soal_mirip[0]).toBe("Saudara 19")
  await expectError(t.undo(), 409, { _tag: "ApiConflict", error: "Soal sebelumnya tidak tersedia lagi." })
})

it("accepts clean replacements in fast mode and holds flagged ones", async () => {
  const t = setup({ reviewMode: "fast" })
  expect((await t.regenerate()).body.status).toBe("accepted")
  t.answer({ ...reply("mcq_single", 9), option_a: "sama", option_b: "sama" } as GeneratedQuestion)
  expect((await t.regenerate()).body).toMatchObject({
    status: "pending",
    qualityFindings: [{ code: "duplicate_options" }]
  })
})

it("applies LaTeX rules to Matematika replacements", async () => {
  const t = setup({ subject: "matematika" })
  t.answer({ ...reply(), text: "Hasil dari 1.824 \\div 12 adalah ...." })
  expect((await t.regenerate()).body).toMatchObject({
    validationStatus: "needs_review",
    validationReason: expect.stringContaining("LaTeX")
  })
  for (const part of ["pemisah ribuan", "_tag", "mcq_single", "number"]) expect(t.calls[0]!.system).toContain(part)
})

it("keeps the original when the replacement fails", async () => {
  const t = setup()
  t.answer(reply("true_false"))
  await expectError(t.regenerate(), 502, aiError())
  t.answer()
  await expectError(t.regenerate(), 502, aiError())
  t.fail(new AiGenerationError({ cause: "quota exceeded" }))
  await expectError(t.regenerate(), 502, aiError())
  t.fail(aiTimeoutError())
  await expectError(t.regenerate(), 502, aiError(AI_TIMEOUT_MESSAGE))
  expect(t.row().text).toBe("Soal asli")

  const offline = setup({}, {}, { curriculumLayer: TestCurriculumFailingLayer() })
  await expectError(offline.regenerate(), 500, dbError("Curriculum lookup failed"))
})

it.each([[reply(), 200], [{ ...reply(), _tag: undefined }, 502]])(
  "decodes a real model reply (%#)",
  async (body, status) => {
    const { layers } = createFakeModelLayersFromText(JSON.stringify([body]))
    const t = setup({}, {}, { aiService: createAiService({ layers }) })
    expect((await t.regenerate()).status).toBe(status)
  }
)

it("undoes a replacement until the content is edited", async () => {
  const image = { source: "svg", svg }
  const t = setup({}, { payload: { image } })
  expect((await t.regenerate()).body.image ?? null).toBeNull()
  await t.patch({ status: "accepted" })
  expect((await t.undo()).body).toMatchObject({ text: "Soal asli", correct: "b", status: "accepted", image })
  expect((await t.undo()).status).toBe(409)
  await t.regenerate()
  await t.patch({ text: "Diedit" })
  expect((await t.undo()).status).toBe(409)
})

it("drops the undo copy on duplicate and finalize", async () => {
  const t = setup({ reviewMode: "fast" })
  await t.regenerate()
  expect(t.row().payload).toContain("Soal asli")
  const copy = (await t.app.post("/exams/e/duplicate")).body
  expect(t.app.row("SELECT payload FROM questions WHERE exam_id = ?", copy.id).payload).not.toContain("Soal asli")
  expect((await t.app.post("/exams/e/finalize")).status).toBe(200)
  expect(t.row().payload).not.toContain("Soal asli")
})
