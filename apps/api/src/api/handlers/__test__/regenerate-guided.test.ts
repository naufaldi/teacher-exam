import type { GeneratedQuestion, QuestionType } from "@teacher-exam/shared"
import { Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeQuestion } from "../../../__test__/fake-exam-ai"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { aiTimeoutError } from "../../../lib/effect-ai/errors"
import { AI_TIMEOUT_MESSAGE } from "../../../lib/effect-ai/provider-http"
import { buildHttpApiTestApp } from "../../../routes/__test__/http-api-setup"
import type { AiService, GenerateInput } from "../../../services/AiService"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

const image = { source: "svg", svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>" }
const tfPayload = {
  statements: [{ text: "x", answer: true }, { text: "y", answer: false }, { text: "z", answer: true }]
}
const reply = (jenis: QuestionType, seed = 7) =>
  fakeQuestion({ nomor: 1, jenis, kesulitan: "sulit", topik: "Lain" }, seed)

let fixture: SqliteD1Fixture
let app: ReturnType<typeof buildHttpApiTestApp>
let calls: Array<GenerateInput>
let next: () => Effect.Effect<ReadonlyArray<GeneratedQuestion>, ReturnType<typeof aiTimeoutError>>

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  calls = []
  next = () => Effect.succeed([reply("mcq_single")])
  fixture.store.exec(`
    INSERT INTO exams (id, user_id, title, subject, grade, difficulty, topics, exam_type, class_context, review_mode, updated_at)
    VALUES ('e', 'teacher', 'Ujian', 'ipas', 5, 'campuran', '["Energi"]', 'sas', 'Suka bola', 'slow', 1000);
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, topic, difficulty, status)
    VALUES ('q1', 'e', 1, 'Soal asli', 'A1', 'B1', 'C1', 'D1', 'c', 'Energi', 'sedang', 'accepted');
  `)
  const aiService = {
    generate: (input: GenerateInput) => {
      calls.push(input)
      return next()
    }
  } as unknown as AiService
  app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer, aiService })
})
afterEach(async () => {
  await app.dispose()
  fixture.close()
})

const post = (path: string, body?: unknown) =>
  app.request(`/api/${path}`, {
    method: "POST",
    ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
  })
const regenerate = (body: unknown = {}) => post("questions/q1/regenerate", body)
const undo = () => post("questions/q1/undo-regenerate")
const patch = (body: unknown) =>
  app.request("/api/questions/q1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
const setPayload = (payload: unknown) =>
  fixture.store.prepare("UPDATE questions SET payload = ? WHERE id = 'q1'").run(JSON.stringify(payload))
const row = () => fixture.store.prepare("SELECT * FROM questions WHERE id = 'q1'").get() as Record<string, any>
const sent = () => JSON.parse(calls[0]!.user)

describe("guided replacement", () => {
  it("keeps the original type, topic and difficulty", async () => {
    fixture.store.exec(
      "UPDATE questions SET type = 'true_false', option_a=NULL, option_b=NULL, option_c=NULL, option_d=NULL, correct_answer=NULL"
    )
    setPayload(tfPayload)
    next = () => Effect.succeed([reply("true_false")])
    const res = await regenerate()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      _tag: "true_false",
      topic: "Energi",
      difficulty: "sedang",
      cognitiveLevel: "C2",
      status: "pending"
    })
    expect(sent()).toMatchObject({
      jenis_soal: "true_false",
      jenis_lembar: "sas",
      konteks_guru: "Suka bola",
      soal_asal: { text: "Soal asli" }
    })
    expect(calls[0]).toMatchObject({ operation: "regenerate", figures: false })
  })

  it("honours a chosen type and direction", async () => {
    next = () => Effect.succeed([reply("mcq_multi")])
    const res = await regenerate({ type: "mcq_multi", direction: "easier" })
    expect(await res.json()).toMatchObject({ _tag: "mcq_multi", correct: ["a", "c"], difficulty: "mudah" })
    expect(sent().kesulitan).toBe("mudah")
  })

  it("rejects a reply of the wrong type and surfaces timeouts", async () => {
    next = () => Effect.succeed([reply("true_false")])
    expect((await regenerate()).status).toBe(502)
    next = () => Effect.fail(aiTimeoutError())
    expect(await (await regenerate()).json()).toMatchObject({ error: AI_TIMEOUT_MESSAGE })
    expect(row()["text"]).toBe("Soal asli")
  })

  it("uses the intended type of a placeholder without sending it as the original", async () => {
    setPayload({ generationFailed: true, intendedType: "true_false" })
    next = () => Effect.succeed([reply("true_false")])
    expect(await (await regenerate()).json()).toMatchObject({ _tag: "true_false" })
    expect(sent().soal_asal).toBeUndefined()
    expect((await undo()).status).toBe(409)
  })

  it("puts same-topic siblings first", async () => {
    const insert = fixture.store.prepare(
      "INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, topic) VALUES (?, 'e', ?, ?, 'a', 'b', 'c', 'd', 'a', ?)"
    )
    for (let n = 2; n < 20; n++) insert.run(`q${n}`, n, `Saudara ${n}`, n === 19 ? "Energi" : "Gaya")
    await regenerate()
    expect(sent().hindari_soal_mirip[0]).toBe("Saudara 19")
  })

  it("accepts clean replacements in fast mode and holds flagged ones", async () => {
    fixture.store.exec("UPDATE exams SET review_mode = 'fast'")
    expect(await (await regenerate()).json()).toMatchObject({ status: "accepted" })
    next = () =>
      Effect.succeed([{ ...reply("mcq_single", 9), option_a: "sama", option_b: "sama" } as GeneratedQuestion])
    expect(await (await regenerate()).json()).toMatchObject({
      status: "pending",
      qualityFindings: [{ code: "duplicate_options" }]
    })
  })
})

describe("undo replacement", () => {
  it("restores the previous question with its image, even after a status change", async () => {
    setPayload({ image })
    const replaced = await (await regenerate()).json()
    expect(replaced.image ?? null).toBeNull()
    await patch({ status: "accepted" })
    const res = await undo()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ text: "Soal asli", correct: "c", status: "accepted", image })
    expect((await undo()).status).toBe(409)
  })

  it("is dropped after a content edit", async () => {
    await regenerate()
    await patch({ text: "Diedit" })
    expect((await undo()).status).toBe(409)
  })

  it("is not copied or kept after finalizing", async () => {
    await regenerate()
    const copy = await (await post("exams/e/duplicate")).json()
    const copied = fixture.store.prepare("SELECT payload FROM questions WHERE exam_id = ?").pluck().get(copy.id)
    expect(String(copied)).not.toContain("Soal asli")
    await patch({ status: "accepted" })
    expect((await post("exams/e/finalize")).status).toBe(200)
    expect(row()["payload"]).not.toContain("Soal asli")
  })
})

describe("verdict lifecycle", () => {
  const flag = () => {
    setPayload({ qualityFindings: [{ code: "near_duplicate", message: "Mirip." }], cognitiveLevel: "C2" })
    fixture.store.exec(
      "UPDATE questions SET status='pending', validation_status='needs_review', validation_reason='Mirip.'"
    )
  }

  it("clears verdicts when content changes and keeps them otherwise", async () => {
    flag()
    expect(await (await patch({ text: "Soal asli", status: "accepted" })).json()).toMatchObject({
      validationStatus: "needs_review"
    })
    const edited = await (await patch({ text: "Soal baru" })).json()
    expect(edited).toMatchObject({ validationStatus: null, validationReason: null, cognitiveLevel: "C2" })
    expect(edited.qualityFindings).toBeUndefined()
  })

  it("blocks fast-mode finalizing until flagged questions are accepted", async () => {
    fixture.store.exec("UPDATE exams SET review_mode = 'fast'")
    flag()
    const res = await post("exams/e/finalize")
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ details: { pendingCount: 1 } })
    await patch({ status: "accepted" })
    expect((await post("exams/e/finalize")).status).toBe(200)
  })
})
