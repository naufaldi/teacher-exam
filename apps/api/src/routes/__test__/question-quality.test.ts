import type { GenerateExamInput } from "@teacher-exam/shared"
import { Effect, Exit, Layer, Stream } from "effect"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { CurriculumService } from "../../api/services/curriculum-service"
import { ObjectStorage } from "../../api/services/object-storage"
import { processQueuedGenerationJobs } from "../../jobs/generation-worker"
import { generateExam } from "../../lib/ai-generate"
import { makeFakeQuestionShape } from "../../lib/ai-generate-mappers"
import { promptVersion } from "../../lib/ai-provenance"
import { recordGeneratedQuestions } from "../../lib/question-quality"
import type { AiService } from "../../services/AiService"
import { buildHttpApiTestApp } from "./http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

const input = {
  subject: "bahasa_indonesia",
  grade: 6,
  difficulty: "sedang",
  topics: ["TopikRahasia"],
  reviewMode: "slow",
  examType: "formatif",
  totalSoal: 5
} as unknown as GenerateExamInput

const ai = (): AiService => ({
  generate: () => Effect.succeed([{ ...makeFakeQuestionShape(1), text: "PenggantiRahasia" }]),
  generateRaw: () =>
    Effect.succeed(JSON.stringify(
      Array.from({ length: 5 }, (_, i) => ({ ...makeFakeQuestionShape(i + 1), text: `Soal nomor ${i + 1}` }))
    )),
  validateCurriculum: () => Effect.succeed([]),
  generateDiscussion: () => Effect.succeed(""),
  streamDiscussion: () => Stream.empty
})

const curriculumLayer = Layer.succeed(CurriculumService, {
  getText: () => Effect.succeed("Materi pelajaran. ".repeat(20)),
  listBabTopics: () => Effect.succeed([]),
  resetCache: () => Effect.void
})
const storageLayer = Layer.succeed(ObjectStorage, {
  getObject: () => Effect.succeed(Buffer.from("")),
  requireObject: () => Effect.void,
  putObject: () => Effect.void,
  deleteObject: () => Effect.void
})

let fixture: SqliteD1Fixture
let app: ReturnType<typeof buildHttpApiTestApp>

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(Layer.mergeAll(fixture.layer, curriculumLayer, storageLayer))) as Effect.Effect<A, E>
  )

async function generate(extra: Partial<GenerateExamInput> = {}): Promise<Array<string>> {
  const result = await run(generateExam("teacher", { ...input, ...extra }, ai()))
  expect(result._tag).toBe("success")
  const body = (result as { body: { questions: Array<{ id: string }> } }).body
  return body.questions.map((q) => q.id)
}

async function send(path: string, method: string, body: unknown) {
  const res = await app.request(`/api/questions/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
  expect(res.status).toBe(200)
}
async function call(path: string, method: string, body?: unknown) {
  const res = await app.request(`/api/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
  expect(res.status).toBeLessThan(300)
  return await res.json() as { id: string; questions: Array<{ id: string }> }
}
const remove = (id: string | undefined) => call(`questions/${id}`, "DELETE")
const examId = () => fixture.store.prepare("SELECT id FROM exams LIMIT 1").pluck().get() as string

const patch = (id: string | undefined, body: unknown) => send(`${id}`, "PATCH", body)
const replace = (id: string | undefined) => send(`${id}/regenerate`, "POST", { hint: "PetunjukRahasia" })

const events = (kind?: string) =>
  fixture.store.prepare(
    `SELECT * FROM question_quality_events ${kind ? "WHERE kind = ?" : ""} ORDER BY rowid`
  ).all(...(kind ? [kind] : [])) as Array<Record<string, unknown>>

const changes = () =>
  events().filter((e) => e["kind"] !== "generated").map((e) => ({
    kind: e["kind"],
    fields: e["changed_fields"],
    size: e["change_size"],
    key: e["key_changed"]
  }))

beforeEach(() => {
  vi.stubEnv("AI_PROVIDER", "openai")
  vi.stubEnv("AI_MODEL", "gpt-6-luna")
  fixture = makeSqliteD1Fixture()
  app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer, aiService: ai(), curriculumLayer })
})

afterEach(async () => {
  await app.dispose()
  fixture.close()
  vi.unstubAllEnvs()
})

describe("question quality events", () => {
  it("ties each generated question to its model, prompt version and settings", async () => {
    const ids = await generate()
    expect(events("generated").map((e) => e["question_id"]).sort()).toEqual([...ids].sort())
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

  it("records queued generation and skips placeholders", async () => {
    await run(generateExam("teacher", { ...input, asyncJob: true }, ai()))
    await run(processQueuedGenerationJobs(ai()))
    expect(events("generated")).toHaveLength(5)

    fixture.store.exec(`DELETE FROM question_quality_events;
      UPDATE questions SET payload = '{"generationFailed":true}' WHERE number > 3`)
    const id = fixture.store.prepare("SELECT id FROM exams").pluck().get()
    await run(recordGeneratedQuestions(input, Exit.succeed({ _tag: "success", status: 201, body: { id } })))
    expect(events("generated")).toHaveLength(3)
  })

  it("records changed fields, change size and key changes without content", async () => {
    const [id] = await generate()
    fixture.store.prepare(`UPDATE questions SET text = 'abcd', option_a = 'A', option_b = 'B', option_c = 'C',
      option_d = 'D', correct_answer = 'a' WHERE id = ?`).run(id)
    await patch(id, { status: "accepted" })
    await patch(id, { text: "abcd" })
    await patch(id, { text: "abxy" })
    await patch(id, { correct: "b" })
    await patch(id, { options: { a: "Z", b: "B", c: "C", d: "D" } })
    expect(changes()).toEqual([
      { kind: "edited", fields: "text", size: 50, key: 0 },
      { kind: "edited", fields: "correct", size: 0, key: 1 },
      { kind: "edited", fields: "options", size: 25, key: 0 }
    ])

    await replace(id)
    expect(changes()[3]).toMatchObject({ kind: "replaced", fields: "text,options,correct", key: 1 })
    expect(events("replaced")[0]).toMatchObject({ question_id: id, model: "gpt-6-luna", grade: 6 })
    expect(JSON.stringify(events())).not.toMatch(/Rahasia|abxy/)
  })

  it("records the replacement direction and the findings a change responds to", async () => {
    const flagged = ai()
    flagged.generateRaw = () =>
      Effect.succeed(JSON.stringify(Array.from({ length: 5 }, (_, i) => ({
        ...makeFakeQuestionShape(i + 1),
        text: `Soal nomor ${i + 1}`,
        ...(i === 0 ? { option_b: "A" } : {})
      }))))
    const result = await run(generateExam("teacher", input, flagged))
    const [id, clean] = (result as { body: { questions: Array<{ id: string }> } }).body.questions.map((q) => q.id)
    const generated = (q: string | undefined) => events("generated").find((e) => e["question_id"] === q)
    expect(generated(id)).toMatchObject({ findings: "duplicate_options", direction: null })
    expect(generated(clean)).toMatchObject({ findings: null })

    await patch(id, { options: { a: "A", b: "B", c: "C", d: "D" } })
    expect(events("edited")[0]).toMatchObject({ findings: "duplicate_options", direction: null })

    fixture.store.prepare("UPDATE questions SET payload = ? WHERE id = ?").run(
      JSON.stringify({ qualityFindings: [{ code: "answer_balance", message: "Rahasia" }] }),
      clean
    )
    await send(`${clean}/regenerate`, "POST", { direction: "wrong_key", hint: "PetunjukRahasia" })
    expect(events("replaced")[0]).toMatchObject({ findings: "answer_balance", direction: "wrong_key" })

    await send(`${clean}/undo-regenerate`, "POST", {})
    expect(events("undone")[0]).toMatchObject({
      question_id: clean,
      findings: "answer_balance",
      direction: "wrong_key"
    })
    expect(JSON.stringify(events())).not.toMatch(/Rahasia/)
  })

  it("detects key and text changes in multi-answer and true/false questions", async () => {
    const [multi, tf] = await generate()
    const set = fixture.store.prepare("UPDATE questions SET type = ?, payload = ? WHERE id = ?")
    set.run("mcq_multi", JSON.stringify({ options: { a: "A", b: "B", c: "C", d: "D" }, correct: ["a", "b"] }), multi)
    const statements = ["satu", "dua", "tiga"].map((text) => ({ text, answer: true }))
    set.run("true_false", JSON.stringify({ statements }), tf)

    await patch(multi, { _tag: "mcq_multi", correct: ["b", "a"] })
    await patch(multi, { _tag: "mcq_multi", correct: ["a", "c"] })
    await patch(tf, {
      _tag: "true_false",
      statements: [{ text: "satu", answer: false }, { text: "dua", answer: true }, { text: "lima", answer: true }]
    })
    expect(changes()).toMatchObject([
      { fields: "correct", key: 1 },
      { fields: "statements,correct", key: 1 }
    ])
  })

  it("keeps a deleted question's history and records the deletion", async () => {
    const [id] = await generate()
    await patch(id, { text: "Baru" })
    fixture.store.prepare("UPDATE questions SET payload = ? WHERE id = ?").run(
      JSON.stringify({ qualityFindings: [{ code: "answer_balance", message: "Rahasia" }] }),
      id
    )
    await remove(id)
    expect(changes()).toEqual([
      { kind: "edited", fields: "text", size: expect.any(Number), key: 0 },
      { kind: "deleted", fields: null, size: null, key: 0 }
    ])
    expect(events("deleted")[0]).toMatchObject({
      exam_id: examId(),
      question_id: id,
      model: "gpt-6-luna",
      findings: "answer_balance"
    })
    expect(events("generated")).toHaveLength(5)
  })

  it("ignores reordering, hand-written questions and copies", async () => {
    const ids = await generate()
    await call(`exams/${examId()}/questions/order`, "PUT", { questionIds: [...ids].reverse() })
    const sheet = await call(`exams/${examId()}/questions`, "POST", {
      _tag: "mcq_single",
      text: "Soal tulisan guru",
      options: { a: "Satu", b: "Dua", c: "Tiga", d: "Empat" },
      correct: "c"
    })
    const copy = await call(`exams/${examId()}/duplicate`, "POST")
    for (const id of [sheet.questions.at(-1)?.id, copy.questions[0]?.id]) {
      await patch(id, { text: "Baru" })
      await replace(id)
      await remove(id)
    }
    expect(changes()).toEqual([])
    expect(events()).toHaveLength(5)
  })

  it("never blocks generation, edits, replacement or deletion when recording fails", async () => {
    fixture.store.exec("DROP TABLE question_quality_events")
    const [id] = await generate()
    await patch(id, { text: "Baru" })
    await replace(id)
    await remove(id)
  })

  it("drops events after 90 days and with their exam", async () => {
    const [old, removed] = await generate()
    await patch(removed, { text: "Baru" })
    fixture.store.prepare("UPDATE question_quality_events SET created_at = ? WHERE question_id = ?")
      .run(Date.now() - 91 * 86_400_000, old)
    await run(processQueuedGenerationJobs(ai()))
    expect(events()).toHaveLength(5)
    fixture.store.exec("DELETE FROM exams")
    expect(events()).toHaveLength(0)
  })

  it("reports rates per review mode through the documented query", async () => {
    const [edited, rekeyed, replaced, undone, deleted] = await generate()
    await generate({ reviewMode: "fast" })
    await patch(edited, { text: "Baru" })
    await patch(edited, { text: "Baru lagi" })
    await patch(rekeyed, { correct: "c" })
    await replace(replaced)
    await replace(undone)
    await send(`${undone}/undo-regenerate`, "POST", {})
    await remove(deleted)

    const guide = readFileSync(new URL("../../../../../docs/ops/QUESTION-QUALITY.md", import.meta.url), "utf8")
    const [rates, ...others] = [...guide.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]!)
    const shared = { subject: "bahasa_indonesia", grade: 6, model: "gpt-6-luna", prompt_version: promptVersion() }
    expect(fixture.store.prepare(rates!).all()).toEqual([
      {
        ...shared,
        review_mode: "fast",
        questions: 5,
        unchanged_pct: 100,
        edited_pct: 0,
        key_changed_pct: 0,
        replaced_pct: 0,
        deleted_pct: 0
      },
      {
        ...shared,
        review_mode: "slow",
        questions: 5,
        unchanged_pct: 20,
        edited_pct: 40,
        key_changed_pct: 20,
        replaced_pct: 20,
        deleted_pct: 20
      }
    ])
    for (const query of others) expect(fixture.store.prepare(query).all().length).toBeGreaterThan(0)
  })
})
