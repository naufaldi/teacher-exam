import type { GenerateExamInput } from "@teacher-exam/shared"
import { Effect, Exit, Layer } from "effect"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { TestCurriculumLayer } from "../../api/services/curriculum-service"
import { ObjectStorage } from "../../api/services/object-storage"
import { processQueuedGenerationJobs } from "../../jobs/generation-worker"
import { generateExam } from "../../lib/ai-generate"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import { promptVersion } from "../../lib/ai-provenance"
import { recordGeneratedQuestions } from "../../lib/question-quality"
import { examApp, multiRow, options, statements, tfRow } from "./exam-fixtures"

const input = {
  subject: "bahasa_indonesia",
  grade: 6,
  difficulty: "sedang",
  topics: ["TopikRahasia"],
  reviewMode: "slow",
  examType: "formatif",
  totalSoal: 5
} as unknown as GenerateExamInput
const curriculumLayer = TestCurriculumLayer("Materi pelajaran. ".repeat(20))
const storageLayer = Layer.succeed(ObjectStorage, {
  getObject: () => Effect.succeed(Buffer.from("")),
  requireObject: () => Effect.void,
  putObject: () => Effect.void,
  deleteObject: () => Effect.void
})

let app: TestApp
let flagFirst = false
const ai = fakeAi({
  generate: () => Effect.succeed([{ ...makeFakeQuestionShape(1), text: "PenggantiRahasia" }]),
  generateRaw: () =>
    Effect.succeed(JSON.stringify(Array.from({ length: 5 }, (_, i) => ({
      ...makeFakeQuestionShape(i + 1),
      text: `Soal nomor ${i + 1}`,
      ...(flagFirst && i === 0 ? { option_b: "A" } : {})
    }))))
})

beforeEach(() => {
  vi.stubEnv("AI_PROVIDER", "openai")
  vi.stubEnv("AI_MODEL", "gpt-6-luna")
  flagFirst = false
  app = examApp({ driver: "d1", aiService: ai, curriculumLayer })
})
afterEach(() => {
  vi.unstubAllEnvs()
})

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(Layer.mergeAll(app.dbLayer, curriculumLayer, storageLayer))) as Effect.Effect<A, E>
  )
async function generate(extra: Partial<GenerateExamInput> = {}): Promise<Array<string>> {
  const result = await run(generateExam("teacher", { ...input, ...extra }, ai))
  expect(result._tag).toBe("success")
  return (result as { body: { questions: Array<{ id: string }> } }).body.questions.map((q) => q.id)
}
async function call(method: string, path: string, body?: unknown) {
  const res = await app.call(method, path, body)
  expect(res.status).toBeLessThan(300)
  return res.body
}
const patch = (id: string | undefined, body: object) => call("PATCH", `/questions/${id}`, body)
const replace = (id: string | undefined, extra: object = {}) =>
  call("POST", `/questions/${id}/regenerate`, { hint: "PetunjukRahasia", ...extra })
const undo = (id: string | undefined) => call("POST", `/questions/${id}/undo-regenerate`)
const remove = (id: string | undefined) => call("DELETE", `/questions/${id}`)
const examId = () => app.row("SELECT id FROM exams LIMIT 1").id
const setPayload = (id: string | undefined, payload: object, type = "mcq_single") =>
  app.store.prepare("UPDATE questions SET type = ?, payload = ? WHERE id = ?").run(type, JSON.stringify(payload), id)
const flag = (id: string | undefined) =>
  setPayload(id, { qualityFindings: [{ code: "answer_balance", message: "Rahasia" }] })
const events = (kind?: string) =>
  app.rows("SELECT * FROM question_quality_events ORDER BY rowid").filter((e) => !kind || e.kind === kind)
const changes = () =>
  events().filter((e) => e.kind !== "generated").map((e) => [e.kind, e.changed_fields, e.change_size, e.key_changed])

it("ties each generated question to its model, prompt version and settings", async () => {
  const ids = await generate()
  expect(events("generated").map((e) => e.question_id).sort()).toEqual([...ids].sort())
  expect(events("generated")[0]).toMatchObject({
    model: "gpt-6-luna",
    prompt_version: promptVersion(),
    subject: "bahasa_indonesia",
    grade: 6,
    exam_type: "formatif",
    source_mode: "default",
    review_mode: "slow"
  })
})

it("records queued generation, skips placeholders and expires old events", async () => {
  await run(generateExam("teacher", { ...input, asyncJob: true }, ai))
  await run(processQueuedGenerationJobs(ai))
  expect(events("generated")).toHaveLength(5)
  app.store.exec(`DELETE FROM question_quality_events;
    UPDATE questions SET payload = '{"generationFailed":true}' WHERE number > 3`)
  await app.run(recordGeneratedQuestions(input, Exit.succeed({ _tag: "success", status: 201, body: { id: examId() } })))
  expect(events("generated")).toHaveLength(3)
  app.store.prepare("UPDATE question_quality_events SET created_at = ? WHERE question_id = ?")
    .run(Date.now() - 91 * 86_400_000, events()[0].question_id)
  await run(processQueuedGenerationJobs(ai))
  expect(events()).toHaveLength(2)
  app.store.exec("DELETE FROM exams")
  expect(events()).toHaveLength(0)
})

it("records changed fields, change size and key changes without content", async () => {
  const [id, multi, tf] = await generate()
  app.store.prepare("UPDATE questions SET text = 'abcd', correct_answer = 'a' WHERE id = ?").run(id)
  await patch(id, { status: "accepted" })
  await patch(id, { text: "abcd" })
  await patch(id, { text: "abxy" })
  await patch(id, { correct: "b" })
  await patch(id, { options: { a: "Z", b: "B", c: "C", d: "D" } })
  expect(changes()).toEqual([["edited", "text", 50, 0], ["edited", "correct", 0, 1], ["edited", "options", 25, 0]])
  await replace(id)
  expect(changes()[3]).toEqual(["replaced", "text,options,correct", expect.any(Number), 1])
  expect(events("replaced")[0]).toMatchObject({ question_id: id, model: "gpt-6-luna", grade: 6 })
  expect(JSON.stringify(events())).not.toMatch(/Rahasia|abxy/)

  setPayload(multi, multiRow.payload, "mcq_multi")
  setPayload(tf, tfRow.payload, "true_false")
  await patch(multi, { _tag: "mcq_multi", correct: ["c", "a"] })
  await patch(multi, { _tag: "mcq_multi", correct: ["a", "b"] })
  await patch(tf, {
    _tag: "true_false",
    statements: [{ text: "Satu", answer: false }, statements[1], { text: "Lima", answer: true }]
  })
  expect(changes().slice(4).map(([, fields, , key]) => [fields, key])).toEqual([
    ["correct", 1],
    ["statements,correct", 1]
  ])
})

it("records the direction and findings behind each change and keeps deleted history", async () => {
  flagFirst = true
  const [id, clean] = await generate()
  const generated = (q: string | undefined) => events("generated").find((e) => e.question_id === q)
  expect(generated(id)).toMatchObject({ findings: "duplicate_options", direction: null })
  expect(generated(clean)).toMatchObject({ findings: null })
  await patch(id, { options: { a: "A", b: "B", c: "C", d: "D" } })
  expect(events("edited")[0]).toMatchObject({ findings: "duplicate_options", direction: null })
  flag(clean)
  await replace(clean, { direction: "wrong_key" })
  await undo(clean)
  const guided = { question_id: clean, findings: "answer_balance", direction: "wrong_key" }
  expect([...events("replaced"), ...events("undone")]).toMatchObject([guided, guided])
  flag(id)
  await remove(id)
  expect(changes().at(-1)).toEqual(["deleted", null, null, 0])
  expect(events("deleted")[0]).toMatchObject({
    exam_id: examId(),
    question_id: id,
    model: "gpt-6-luna",
    findings: "answer_balance"
  })
  expect(events()).toHaveLength(9)
  expect(JSON.stringify(events())).not.toMatch(/Rahasia/)
})

it("ignores reordering, hand-written questions and copies", async () => {
  const ids = await generate()
  const exam = `/exams/${examId()}`
  await call("PUT", `${exam}/questions/order`, { questionIds: [...ids].reverse() })
  const sheet = await call("POST", `${exam}/questions`, { _tag: "mcq_single", text: "Guru", options, correct: "c" })
  const copy = await call("POST", `${exam}/duplicate`)
  for (const id of [sheet.questions.at(-1).id, copy.questions[0].id]) {
    await patch(id, { text: "Baru" })
    await replace(id)
    await remove(id)
  }
  expect(events()).toHaveLength(5)
})

it("never blocks generation, edits, replacement or deletion when recording fails", async () => {
  app.store.exec("DROP TABLE question_quality_events")
  const [id] = await generate()
  await patch(id, { text: "Baru" })
  await replace(id)
  await remove(id)
})

it("reports rates per review mode through the documented query", async () => {
  const [edited, rekeyed, replaced, undone, deleted] = await generate()
  await generate({ reviewMode: "fast" })
  await patch(edited, { text: "Baru" })
  await patch(edited, { text: "Baru lagi" })
  await patch(rekeyed, { correct: "c" })
  await replace(replaced)
  await replace(undone)
  await undo(undone)
  await remove(deleted)
  const guide = readFileSync(new URL("../../../../../docs/ops/QUESTION-QUALITY.md", import.meta.url), "utf8")
  const [rates, ...others] = [...guide.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => app.rows(m[1]!))
  const row = (review_mode: string, unchanged_pct: number, edited_pct: number, rest: number) => ({
    subject: "bahasa_indonesia",
    grade: 6,
    model: "gpt-6-luna",
    prompt_version: promptVersion(),
    review_mode,
    questions: 5,
    unchanged_pct,
    edited_pct,
    key_changed_pct: rest,
    replaced_pct: rest,
    deleted_pct: rest
  })
  expect(rates).toEqual([row("fast", 100, 0, 0), row("slow", 20, 40, 20)])
  for (const rows of others) expect(rows.length).toBeGreaterThan(0)
})
