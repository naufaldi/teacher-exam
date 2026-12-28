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
