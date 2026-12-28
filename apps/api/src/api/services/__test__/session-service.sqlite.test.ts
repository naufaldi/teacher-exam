import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import Database from "better-sqlite3"
import { Effect, Either, Layer } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const HOUR = 60 * 60_000
const INPUT = {
  classId: "cls-1",
  opensAt: new Date(Date.now() - HOUR).toISOString(),
  closesAt: new Date(Date.now() + HOUR).toISOString()
}

let filename = ""

function seed(file: string) {
  const sqlite = new Database(file)
  try {
    const user = sqlite.prepare("INSERT INTO user (id, name, email, username) VALUES (?, ?, ?, ?)")
    user.run("guru-1", "Guru Satu", "guru1@example.test", "guru1")
    user.run("guru-2", "Guru Dua", "guru2@example.test", "guru2")
    const cls = sqlite.prepare("INSERT INTO classes (id, user_id, name) VALUES (?, ?, ?)")
    cls.run("cls-1", "guru-1", "5A")
    cls.run("cls-2", "guru-2", "6B")
    const exam = sqlite.prepare(
      "INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES (?, ?, ?, 5, 'sedang', 'final')"
    )
    exam.run("exam-1", "guru-1", "Ujian Guru Satu")
    exam.run("exam-2", "guru-2", "Ujian Guru Dua")
    sqlite.prepare(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status) VALUES ('ses-other', 'exam-2', 'cls-2', 'AAAAAA', ?, ?, 'open')"
    ).run(Date.now() - HOUR, Date.now() + HOUR)
  } finally {
    sqlite.close()
  }
}

function sessionRows(file: string) {
  const sqlite = new Database(file, { readonly: true })
  try {
    return sqlite.prepare("SELECT id, exam_id AS examId, session_code AS code FROM exam_sessions ORDER BY id")
      .all() as Array<
        { id: string; examId: string; code: string }
      >
  } finally {
    sqlite.close()
  }
}

function forceCodes(codes: Array<string>) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
  const draws = codes.flatMap((code) => [...code].map((ch) => alphabet.indexOf(ch)))
  let next = 0
  return vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(
    <T extends ArrayBufferView | null>(array: T) => {
      const view = array as unknown as Uint32Array
      view[0] = draws[Math.min(next, draws.length - 1)]!
      next += 1
      return array
    }
  )
}

async function loadSessions(file: string) {
  vi.resetModules()
  vi.doMock("@teacher-exam/db", async () => await import("@teacher-exam/db/schema"))
  const [{ SessionService, SessionServiceLive }, { DbClient }, SqliteDrizzle, { SqliteClient }, schema] = await Promise
    .all([
      import("../session-service"),
      import("../db"),
      import("@effect/sql-drizzle/Sqlite"),
      import("@effect/sql-sqlite-node"),
      import("@teacher-exam/db/schema")
    ])
  const dbLayer = Layer.effect(
    DbClient,
    Effect.map(
      SqliteDrizzle.makeWithConfig(
        { schema: schema as Record<string, unknown> } as Parameters<typeof SqliteDrizzle.makeWithConfig>[0]
      ),
      (db) => db as never
    )
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })))
  const layer = SessionServiceLive.pipe(Layer.provideMerge(dbLayer))
  const run = <A, E>(f: (s: typeof SessionService.Service) => Effect.Effect<A, E>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const sessions = yield* SessionService
          return yield* Effect.either(f(sessions))
        }).pipe(Effect.provide(layer))
      )
    )
  return { run }
}

function seedOpenSession(file: string) {
  const sqlite = new Database(file)
  try {
    sqlite.prepare(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, duration_minutes, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run("ses-open", "exam-1", "cls-1", "ABC123", Date.now() - HOUR, Date.now() + HOUR, 60, "open")
  } finally {
    sqlite.close()
  }
}

function readAttemptRow(file: string, token: string) {
  const sqlite = new Database(file, { readonly: true })
  try {
    return sqlite.prepare("SELECT answers, submitted_at AS submittedAt FROM session_students WHERE token = ?")
      .get(token) as { answers: string | null; submittedAt: number | null } | undefined
  } finally {
    sqlite.close()
  }
}

const MIXED_DRAFT = {
  "q-1": { _tag: "mcq_single", answer: "a" },
  "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
  "q-3": { _tag: "true_false", answers: [true, null, null] }
}
const MIXED_SUBMITTED = {
  "q-1": { _tag: "mcq_single", answer: "b" },
  "q-2": { _tag: "mcq_multi", answers: ["c", "a"] },
  "q-3": { _tag: "true_false", answers: [true, false, null] }
}

describe("student answer submission against SQLite", () => {
  beforeEach(async () => {
    const dir = mkdtempSync(join(tmpdir(), "teacher-exam-session-answers-"))
    filename = join(dir, "sessions.sqlite")
    await applySqliteMigrations(filename)
    seed(filename)
    seedOpenSession(filename)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("autosaves draft answers, resumes them, and persists the submitted answers for every supported type", async () => {
    const { run } = await loadSessions(filename)
    const started = Either.getOrThrow(await run((s) => s.startSession("ABC123", { studentName: "Budi" })))
    expect(started.answers).toEqual({})
    const token = started.token

    const saved = await run((s) => s.saveAnswers("ABC123", { token, answers: MIXED_DRAFT }))
    expect(Either.isRight(saved)).toBe(true)
    const draftRow = readAttemptRow(filename, token)
    expect(draftRow?.submittedAt).toBeNull()
    expect(JSON.parse(draftRow?.answers ?? "null")).toEqual(MIXED_DRAFT)

    const resumed = Either.getOrThrow(await run((s) => s.startSession("ABC123", { token })))
    expect(resumed.submittedAt).toBeNull()
    expect(resumed.answers).toEqual(MIXED_DRAFT)

    const submitted = await run((s) => s.submitSession("ABC123", { token, answers: MIXED_SUBMITTED }))
    expect(Either.isRight(submitted)).toBe(true)
    const submittedRow = readAttemptRow(filename, token)
    expect(submittedRow?.submittedAt).not.toBeNull()
    expect(JSON.parse(submittedRow?.answers ?? "null")).toEqual(MIXED_SUBMITTED)

    const reopened = Either.getOrThrow(await run((s) => s.startSession("ABC123", { token })))
    expect(reopened.submittedAt).not.toBeNull()
    expect(reopened.answers).toEqual(MIXED_SUBMITTED)
  })

  it("keeps the first submitted answers when a duplicate submit or a late autosave arrives", async () => {
    const { run } = await loadSessions(filename)
    const started = Either.getOrThrow(await run((s) => s.startSession("ABC123", { studentName: "Budi" })))
    const token = started.token
    const first = await run((s) => s.submitSession("ABC123", { token, answers: MIXED_SUBMITTED }))
    expect(Either.isRight(first)).toBe(true)
    const firstRow = readAttemptRow(filename, token)

    const overwrite = { "q-1": { _tag: "mcq_single", answer: "d" } }
    const duplicate = await run((s) => s.submitSession("ABC123", { token, answers: overwrite }))
    expect(Either.isLeft(duplicate) && duplicate.left._tag).toBe("SessionAlreadySubmittedError")

    const lateSave = await run((s) => s.saveAnswers("ABC123", { token, answers: overwrite }))
    expect(Either.isLeft(lateSave) && lateSave.left._tag).toBe("SessionAlreadySubmittedError")

    const finalRow = readAttemptRow(filename, token)
    expect(finalRow?.submittedAt).toBe(firstRow?.submittedAt)
    expect(JSON.parse(finalRow?.answers ?? "null")).toEqual(MIXED_SUBMITTED)
  })

  it("keeps the submitted answers when a stale autosave races the submit", async () => {
    const { run } = await loadSessions(filename)
    const started = Either.getOrThrow(await run((s) => s.startSession("ABC123", { studentName: "Budi" })))
    const token = started.token
    const stale = { "q-1": { _tag: "mcq_single", answer: "a" } }
    const [saved, submitted] = Either.getOrThrow(
      await run((s) =>
        Effect.all([
          Effect.either(s.saveAnswers("ABC123", { token, answers: stale })),
          Effect.either(s.submitSession("ABC123", { token, answers: MIXED_SUBMITTED }))
        ], { concurrency: "unbounded" })
      )
    )

    expect(Either.isRight(submitted)).toBe(true)
    if (Either.isLeft(saved)) {
      expect(saved.left._tag).toBe("SessionAlreadySubmittedError")
    }
    const row = readAttemptRow(filename, token)
    expect(row?.submittedAt).not.toBeNull()
    expect(JSON.parse(row?.answers ?? "null")).toEqual(MIXED_SUBMITTED)
  })
})

describe("creating an exam session against SQLite", () => {
  beforeEach(async () => {
    const dir = mkdtempSync(join(tmpdir(), "teacher-exam-session-code-"))
    filename = join(dir, "sessions.sqlite")
    await applySqliteMigrations(filename)
    seed(filename)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("draws a new code when the first one belongs to another teacher's session", async () => {
    forceCodes(["AAAAAA", "BBBBBB"])
    const { run } = await loadSessions(filename)

    const created = await run((s) => s.createSession("guru-1", "exam-1", INPUT))
    const other = await run((s) => s.getPublicSession("AAAAAA"))

    expect(Either.getOrThrow(created).sessionCode).toBe("BBBBBB")
    expect(Either.getOrThrow(other)?.title).toBe("Ujian Guru Dua")
    expect(sessionRows(filename).map((row) => [row.examId, row.code]).sort()).toEqual([
      ["exam-1", "BBBBBB"],
      ["exam-2", "AAAAAA"]
    ])
  })

  it("fails with a save error and writes nothing when every drawn code is taken", async () => {
    forceCodes(["AAAAAA"])
    const { run } = await loadSessions(filename)

    const created = await run((s) => s.createSession("guru-1", "exam-1", INPUT))

    expect(Either.isLeft(created) && created.left._tag).toBe("SessionSaveError")
    expect(sessionRows(filename).map((row) => row.id)).toEqual(["ses-other"])
  })

  it("gives two sessions created at the same time different codes", async () => {
    forceCodes(["AAAAAA", "CCCCCC", "CCCCCC", "DDDDDD"])
    const { run } = await loadSessions(filename)

    const both = await run((s) =>
      Effect.all([s.createSession("guru-1", "exam-1", INPUT), s.createSession("guru-1", "exam-1", INPUT)], {
        concurrency: "unbounded"
      })
    )

    const codes = Either.getOrThrow(both).map((session) => session.sessionCode).sort()
    expect(codes).toEqual(["CCCCCC", "DDDDDD"])
    expect(sessionRows(filename).map((row) => row.code).sort()).toEqual(["AAAAAA", "CCCCCC", "DDDDDD"])
  })

  it("reports an unrelated database failure without retrying it as a code collision", async () => {
    const sqlite = new Database(filename)
    sqlite.exec(
      "CREATE TRIGGER reject_sessions BEFORE INSERT ON exam_sessions BEGIN SELECT RAISE(ABORT, 'disk quota'); END"
    )
    sqlite.close()
    const rng = forceCodes(["EEEEEE", "FFFFFF"])
    const { run } = await loadSessions(filename)

    const created = await run((s) => s.createSession("guru-1", "exam-1", INPUT))

    expect(Either.isLeft(created) && created.left._tag).toBe("ApiDatabaseError")
    expect(rng).toHaveBeenCalledTimes(6)
    expect(sessionRows(filename).map((row) => row.id)).toEqual(["ses-other"])
  })
})
