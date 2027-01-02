import { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import { createHmac } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { initAuth } from "../../../lib/auth"
import { buildHttpApiTestApp } from "../../../routes/__test__/http-api-setup"
import { setRateLimitD1, takePersistedRateLimitHit } from "../../lib/rate-limit-core"
import { DbClient } from "../../services/db"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

let fixture: SqliteD1Fixture
let app: ReturnType<typeof buildHttpApiTestApp>

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
})

afterEach(async () => {
  setRateLimitD1(undefined)
  await app.dispose()
  fixture.close()
})

function seedExam(count: number, owner = "teacher") {
  fixture.store.prepare(`
    INSERT INTO exams (id, user_id, title, subject, grade, difficulty, topics, status, semester, exam_type,
      discussion_md, discussion_stale, is_public, public_share_slug, banked_at)
    VALUES ('src', ?, 'Matematika / Kelas 5 / UAS', 'matematika', 5, 'sedang', '["Pecahan"]', 'final', 'ganjil', 'sas',
      'Pembahasan', 1, 1, 'slug', 1000)
  `).run(owner)
  const insert = fixture.store.prepare(`
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, status)
    VALUES (?, 'src', ?, ?, '1', '2', '3', '4', 'a', 'accepted')
  `)
  for (let n = 1; n <= count; n++) insert.run(`q${n}`, n, `Soal ${n}`)
}

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  })

const count = (query: string, ...params: Array<unknown>) => fixture.store.prepare(query).pluck().get(...params)

const copies = [
  {
    name: "duplicate",
    run: async () => {
      const res = await send("POST", "/api/exams/src/duplicate")
      return { status: res.status, id: ((await res.json().catch(() => ({}))) as { id: string }).id }
    }
  },
  {
    name: "reuse",
    run: async () => {
      const res = await send("POST", "/api/bank/use-sheet", { sourceExamId: "src" })
      return { status: res.status, id: ((await res.json().catch(() => ({}))) as { examId: string }).examId }
    }
  }
]

it.each(copies)("$name copies 50 questions with semester and discussion state", async ({ run }) => {
  seedExam(50)
  const { id, status } = await run()
  expect(status).toBe(201)
  expect(count("SELECT count(*) FROM questions WHERE exam_id = ?", id)).toBe(50)
  expect(
    fixture.store.prepare(
      "SELECT user_id, status, semester, discussion_stale, is_public, public_share_slug, banked_at FROM exams WHERE id = ?"
    ).get(id)
  ).toEqual({
    user_id: "teacher",
    status: "draft",
    semester: "ganjil",
    discussion_stale: 1,
    is_public: 0,
    public_share_slug: null,
    banked_at: null
  })
  expect(fixture.roundTrips).toContain("batch")
})

it.each(copies)("$name leaves no empty exam when a question insert fails", async ({ run }) => {
  seedExam(10)
  fixture.store.exec(`
    CREATE TRIGGER fail_copy BEFORE INSERT ON questions WHEN NEW.number = 10
    BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;
  `)
  expect((await run()).status).toBe(500)
  expect(count("SELECT count(*) FROM exams")).toBe(1)
  expect(count("SELECT count(*) FROM questions")).toBe(10)
})

it("rejects more than 100 bound parameters like D1", async () => {
  const query = (n: number) =>
    Effect.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient
        return yield* Effect.either(sql.unsafe(`SELECT ${Array(n).fill("?").join(",")}`, Array(n).fill(1)))
      }).pipe(Effect.provide(fixture.layer))
    )
  expect((await query(100))._tag).toBe("Right")
  expect((await query(101))._tag).toBe("Left")
})

it("adds 40 students in one request", async () => {
  fixture.store.exec("INSERT INTO classes (id, user_id, name) VALUES ('c', 'teacher', '5A')")
  const students = Array.from({ length: 40 }, (_, i) => ({ name: `Siswa ${i + 1}` }))
  const res = await send("POST", "/api/classes/c/students", { students })
  expect(res.status).toBe(201)
  expect(count("SELECT count(*) FROM students")).toBe(40)
})

it("stores validation results for 20 questions in one batch", async () => {
  seedExam(20)
  const res = await send("POST", "/api/exams/src/validate-curriculum")
  expect(res.status).toBe(200)
  expect(count("SELECT count(*) FROM questions WHERE validation_status IS NOT NULL")).toBe(20)
  expect(fixture.roundTrips.filter((trip) => trip === "batch")).toHaveLength(1)
  expect(fixture.roundTrips.filter((trip) => /^update/i.test(trip))).toEqual([])
})

it("patches an exam in three round trips", async () => {
  seedExam(2)
  const res = await send("PATCH", "/api/exams/src", { instructions: "Baca teliti" })
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ id: "src", instructions: "Baca teliti", questions: [{}, {}] })
  expect(fixture.roundTrips).toHaveLength(3)
  expect((await send("PATCH", "/api/exams/missing", { instructions: "x" })).status).toBe(404)
})

it("records a persisted rate-limit hit in two round trips", async () => {
  let trips = 0
  setRateLimitD1({
    prepare: (query) => ({
      bind: (...params) => ({
        run: async () => {
          trips++
          return fixture.store.prepare(query).run(...params)
        },
        first: async <T = unknown>() => {
          trips++
          return (fixture.store.prepare(query).get(...params) as T | undefined) ?? null
        }
      })
    })
  })
  const hit = () => Effect.runPromise(takePersistedRateLimitHit("k", [{ windowMs: 60_000, max: 1 }], 1_000_000))
  expect(await hit()).toEqual({ allowed: true })
  expect(trips).toBe(2)
  expect(await hit()).toEqual({ allowed: false, retryAfterSec: 60 })
  expect(trips).toBe(4)
})

it("looks up the session once per request", async () => {
  const db = await Effect.runPromise(Effect.provide(DbClient, fixture.layer))
  initAuth(db)
  fixture.store.prepare("INSERT INTO session (id, expires_at, token, user_id) VALUES ('s', ?, 'tok', 'teacher')")
    .run(Date.now() + 7 * 86_400_000)
  const signature = createHmac("sha256", process.env["SESSION_SECRET"]!).update("tok").digest("base64")
  const live = buildHttpApiTestApp({ dbLayer: fixture.layer })
  try {
    const headers = { cookie: `better-auth.session_token=${encodeURIComponent(`tok.${signature}`)}` }
    for (let i = 0; i < 2; i++) {
      fixture.roundTrips.length = 0
      expect((await live.request("/api/exams", { headers })).status).toBe(200)
      expect(fixture.roundTrips.filter((trip) => /from "session"/i.test(trip))).toHaveLength(1)
    }
  } finally {
    await live.dispose()
  }
})
