import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../../../routes/__test__/http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

const options = { a: "Satu", b: "Dua", c: "Tiga", d: "Empat" }
const single = { _tag: "mcq_single", text: "Soal tulisan guru", options, correct: "c" }

type Sheet = {
  discussionStale?: boolean
  generationIncomplete?: boolean
  questions: Array<{ id: string; number: number }>
}

let fixture: SqliteD1Fixture
let app: ReturnType<typeof buildHttpApiTestApp>

function seedExam(id: string, count: number, opts: { user?: string; status?: string; discussion?: string } = {}) {
  fixture.store.prepare(
    `INSERT INTO exams (id, user_id, title, grade, difficulty, status, discussion_md, updated_at)
     VALUES (?, ?, 'Ujian', 5, 'sedang', ?, ?, 1000)`
  ).run(id, opts.user ?? "teacher", opts.status ?? "draft", opts.discussion ?? null)
  const insert = fixture.store.prepare(
    `INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer)
     VALUES (?, ?, ?, ?, 'A', 'B', 'C', 'D', 'a')`
  )
  for (let n = 1; n <= count; n++) insert.run(`${id}-${n}`, id, n, `Soal ${n}`)
}

function send(method: string, path: string, body?: unknown) {
  return app.request(`/api${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
}

const add = (examId: string, body: unknown = single) => send("POST", `/exams/${examId}/questions`, body)
const remove = (id: string) => send("DELETE", `/questions/${id}`)
const reorder = (examId: string, questionIds: Array<string>) =>
  send("PUT", `/exams/${examId}/questions/order`, { questionIds })

const stored = (examId: string) =>
  fixture.store.prepare("SELECT id, number FROM questions WHERE exam_id = ? ORDER BY number").all(examId) as Array<
    { id: string; number: number }
  >
const examRow = (examId: string) =>
  fixture.store.prepare("SELECT updated_at, discussion_stale FROM exams WHERE id = ?").get(examId) as {
    updated_at: number
    discussion_stale: number
  }

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
})

afterEach(async () => {
  await app.dispose()
  fixture.close()
})

describe("add question", () => {
  it.each([
    single,
    { _tag: "mcq_multi", text: "Pilih dua", options, correct: ["a", "d"] },
    {
      _tag: "true_false",
      text: "Benar atau salah",
      statements: [
        { text: "Satu", answer: true },
        { text: "Dua", answer: false },
        { text: "Tiga", answer: true }
      ]
    }
  ])("appends an accepted $_tag question", async (input) => {
    seedExam("e", 2)
    const res = await add("e", input)
    expect(res.status).toBe(201)
    const sheet = await res.json() as Sheet
    expect(sheet.questions.map((q) => q.number)).toEqual([1, 2, 3])
    expect(sheet.questions[2]).toMatchObject({ ...input, examId: "e", status: "accepted" })
  })

  it("rejects incomplete content and a 51st question", async () => {
    seedExam("e", 50)
    expect((await add("e", { ...single, text: "" })).status).toBe(422)
    const res = await add("e")
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("50") })
    expect(stored("e")).toHaveLength(50)
  })
})

describe("delete question", () => {
  it("removes the question and renumbers the rest", async () => {
    seedExam("e", 3)
    const res = await remove("e-1")
    expect(res.status).toBe(200)
    const expected = [{ id: "e-2", number: 1 }, { id: "e-3", number: 2 }]
    expect((await res.json() as Sheet).questions.map(({ id, number }) => ({ id, number }))).toEqual(expected)
    expect(stored("e")).toEqual(expected)
  })

  it("keeps the last remaining question", async () => {
    seedExam("e", 1)
    expect((await remove("e-1")).status).toBe(422)
    expect(stored("e")).toHaveLength(1)
  })
})

describe("reorder questions", () => {
  it("renumbers all 50 questions in the requested order", async () => {
    seedExam("e", 50)
    const ids = stored("e").map((q) => q.id).reverse()
    const res = await reorder("e", ids)
    expect(res.status).toBe(200)
    expect(stored("e")).toEqual(ids.map((id, i) => ({ id, number: i + 1 })))
  })

  it("rejects an order that does not match the sheet", async () => {
    seedExam("e", 2)
    seedExam("f", 1)
    expect((await reorder("e", ["e-1"])).status).toBe(409)
    expect((await reorder("e", ["e-1", "f-1"])).status).toBe(409)
    expect((await reorder("e", ["e-1", "e-1"])).status).toBe(422)
    expect(stored("e").map((q) => q.id)).toEqual(["e-1", "e-2"])
  })
})

describe("compose rules", () => {
  const actions = {
    add: () => add("e"),
    remove: () => remove("e-1"),
    reorder: () => reorder("e", ["e-2", "e-1"])
  }

  it.each(Object.entries(actions))("%s touches the exam and marks an existing discussion stale", async (_, act) => {
    seedExam("e", 2, { discussion: "Pembahasan" })
    const res = await act()
    expect(res.ok).toBe(true)
    expect((await res.json() as Sheet).discussionStale).toBe(true)
    expect(examRow("e").updated_at).toBeGreaterThan(1000)
    expect(examRow("e").discussion_stale).toBe(1)
  })

  it.each(Object.entries(actions))("%s leaves the stale flag off without a discussion", async (_, act) => {
    seedExam("e", 2)
    expect((await act()).ok).toBe(true)
    expect(examRow("e").updated_at).toBeGreaterThan(1000)
    expect(examRow("e").discussion_stale).toBe(0)
  })

  it.each(Object.entries(actions))("%s rolls back when the exam update fails", async (_, act) => {
    seedExam("e", 2)
    const before = stored("e")
    fixture.store.exec("CREATE TRIGGER no_touch BEFORE UPDATE ON exams BEGIN SELECT RAISE(ABORT, 'nope'); END")
    expect((await act()).status).toBe(500)
    expect(stored("e")).toEqual(before)
  })

  it.each(Object.entries(actions))("%s is hidden from other teachers", async (_, act) => {
    seedExam("e", 2, { user: "other" })
    const res = await act()
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: "NOT_FOUND" })
    expect(examRow("e").updated_at).toBe(1000)
  })

  it.each(Object.entries(actions))("%s is refused on a final sheet", async (_, act) => {
    seedExam("e", 2, { status: "final" })
    expect((await act()).status).toBe(409)
    expect(stored("e").map((q) => q.id)).toEqual(["e-1", "e-2"])
  })

  it("is refused while questions are still being generated", async () => {
    seedExam("e", 0)
    fixture.store.exec(
      "INSERT INTO generation_jobs (id, exam_id, status, questions_target) VALUES ('j', 'e', 'running', 10)"
    )
    expect((await add("e")).status).toBe(409)
  })

  it("lets only one of two simultaneous deletes through", async () => {
    seedExam("e", 2)
    const results = await Promise.all([remove("e-1"), remove("e-2")])
    expect(results.filter((res) => res.status === 200)).toHaveLength(1)
    expect(results.every((res) => [200, 409, 422].includes(res.status))).toBe(true)
    expect(stored("e").map((q) => q.number)).toEqual([1])
  })
})

describe("hand-writing a failed question", () => {
  beforeEach(() => {
    seedExam("e", 1)
    fixture.store.exec(
      `UPDATE questions SET payload = '{"generationFailed":true}', validation_status = 'needs_review',
       validation_reason = 'Soal tidak ada dalam output AI.'`
    )
  })

  it("clears the failed mark and the stale validation reason", async () => {
    const res = await send("PATCH", "/questions/e-1", { ...single, status: "accepted" })
    expect(res.status).toBe(200)
    const saved = await res.json()
    expect(saved).toMatchObject({ status: "accepted", validationStatus: null, validationReason: null })
    expect(saved).not.toHaveProperty("generationFailed")
    const sheet = await (await send("GET", "/exams/e")).json() as Sheet
    expect(sheet.generationIncomplete).toBeUndefined()
  })

  it("keeps the reason when only the status changes", async () => {
    const res = await send("PATCH", "/questions/e-1", { status: "accepted" })
    expect(await res.json()).toMatchObject({ generationFailed: true, validationStatus: "needs_review" })
  })
})
