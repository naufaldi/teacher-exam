import { Effect, Stream } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { AiGenerationError } from "../../../errors"
import { buildHttpApiTestApp } from "../../../routes/__test__/http-api-setup"
import type { AiService } from "../../../services/AiService"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

let fixture: SqliteD1Fixture
let app: ReturnType<typeof buildHttpApiTestApp>
let stream: Stream.Stream<string, AiGenerationError>

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  stream = Stream.succeed("Pembahasan baru")
  fixture.store.exec(`
    INSERT INTO exams (id, user_id, title, grade, difficulty, status, exam_type, discussion_md)
      VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'final', 'formatif', 'Pembahasan lama'),
             ('empty', 'teacher', 'Ujian', 5, 'sedang', 'draft', 'formatif', NULL),
             ('f', 'other', 'Ujian', 5, 'sedang', 'final', 'formatif', 'Milik lain');
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, topic, difficulty)
      VALUES ('q', 'e', 1, 'Luas?', '154', '24', '11', '0', 'a', 'Luas', 'sedang'),
             ('q2', 'empty', 1, 'Luas?', '154', '24', '11', '0', 'a', 'Luas', 'sedang');
  `)
  const aiService = {
    streamDiscussion: () => stream,
    generate: () =>
      Effect.succeed([{
        _tag: "mcq_single",
        number: 1,
        text: "Soal pengganti",
        option_a: "1",
        option_b: "2",
        option_c: "3",
        option_d: "4",
        correct_answer: "b",
        topic: "Luas",
        difficulty: "sedang"
      }])
  } as unknown as AiService
  app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer, aiService })
})

afterEach(async () => {
  await app.dispose()
  fixture.close()
})

const send = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })

const exam = async (id = "e") =>
  await (await app.request(`/api/exams/${id}`)).json() as { discussionMd: string | null; discussionStale?: boolean }

const markStale = () => fixture.store.exec("UPDATE exams SET discussion_stale = 1 WHERE id = 'e'")

it("marks pembahasan stale when question content changes", async () => {
  await send("PATCH", "/questions/q", { status: "accepted" })
  expect((await exam()).discussionStale).toBeUndefined()
  await send("PATCH", "/questions/q", { _tag: "mcq_single", correct: "b" })
  expect(await exam()).toMatchObject({ discussionMd: "Pembahasan lama", discussionStale: true })
})

it("marks pembahasan stale when a question is replaced", async () => {
  expect((await send("POST", "/questions/q/regenerate", {})).status).toBe(200)
  expect((await exam()).discussionStale).toBe(true)
})

it("marks pembahasan stale when a replacement is undone", async () => {
  await send("POST", "/questions/q/regenerate", {})
  fixture.store.exec("UPDATE exams SET discussion_stale = 0 WHERE id = 'e'")
  expect((await send("POST", "/questions/q/undo-regenerate")).status).toBe(200)
  expect((await exam()).discussionStale).toBe(true)
})

it("leaves sheets without pembahasan unmarked", async () => {
  await send("PATCH", "/questions/q2", { text: "Baru?" })
  expect((await exam("empty")).discussionStale).toBeUndefined()
})

it("regenerates existing pembahasan only when replacement is requested", async () => {
  markStale()
  expect((await send("POST", "/exams/e/discussion")).status).toBe(409)
  const response = await send("POST", "/exams/e/discussion?replace=true")
  expect(await response.text()).toContain("event: done")
  const updated = await exam()
  expect(updated.discussionMd).toBe("Pembahasan baru")
  expect(updated.discussionStale).toBeUndefined()
})

it("keeps the previous pembahasan when regeneration fails", async () => {
  stream = Stream.fail(new AiGenerationError({ cause: "putus" }))
  expect(await (await send("POST", "/exams/e/discussion?replace=true")).text()).toContain("event: error")
  expect((await exam()).discussionMd).toBe("Pembahasan lama")
})

it("stores a hand-edited pembahasan and clears the stale mark", async () => {
  markStale()
  const response = await send("PUT", "/exams/e/discussion", { discussionMd: "  Versi guru  " })
  expect(response.status).toBe(200)
  const updated = await exam()
  expect(updated.discussionMd).toBe("Versi guru")
  expect(updated.discussionStale).toBeUndefined()
})

it("rejects empty edits and edits to another teacher's sheet", async () => {
  expect((await send("PUT", "/exams/e/discussion", { discussionMd: "   " })).status).toBe(422)
  expect((await send("PUT", "/exams/f/discussion", { discussionMd: "x" })).status).toBe(404)
})

it("keeps a sheet readable after a long generated pembahasan", async () => {
  stream = Stream.succeed("x".repeat(60_000))
  await (await send("POST", "/exams/e/discussion?replace=true")).text()
  expect((await app.request("/api/exams/e")).status).toBe(200)
})
