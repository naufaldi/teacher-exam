import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import Database from "better-sqlite3"
import { Effect, Layer } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeAll, describe, expect, it, vi } from "vitest"

const NOW = Date.now()
const MINUTE = 60_000

let filename = ""

function seed(file: string) {
  const sqlite = new Database(file)
  try {
    sqlite.prepare("INSERT INTO user (id, name, email, username) VALUES (?, ?, ?, ?)").run(
      "guru-1",
      "Guru Satu",
      "guru1@example.test",
      "guru1"
    )
    sqlite.prepare("INSERT INTO classes (id, user_id, name) VALUES (?, ?, ?)").run("cls-1", "guru-1", "5A")
    sqlite.prepare(
      "INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("exam-1", "guru-1", "Uji Sinkron", 5, "sedang", "final")
    sqlite.prepare(
      "INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, type, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run("q-1", "exam-1", 1, "2 + 2 = ?", "3", "4", "5", "6", "b", "mcq_single", "accepted")
    sqlite.prepare(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, duration_minutes, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run("ses-1", "exam-1", "cls-1", "SYNC01", NOW - 120 * MINUTE, NOW - 10 * MINUTE, 30, "closed")
    const student = sqlite.prepare(
      "INSERT INTO session_students (id, session_id, student_name, token, joined_at, submitted_at, answers) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    for (const [id, name, answer] of [["ss-1", "Budi", "b"], ["ss-2", "Siti", "a"]] as const) {
      student.run(
        id,
        "ses-1",
        name,
        `tok-${id}`,
        NOW - 60 * MINUTE,
        NOW - 30 * MINUTE,
        JSON.stringify({ "q-1": { _tag: "mcq_single", answer } })
      )
    }
    sqlite.prepare(
      "INSERT INTO session_students (id, session_id, student_name, token, joined_at) VALUES ('ss-3', 'ses-1', 'Yoga', 'tok-ss-3', ?)"
    ).run(NOW - 60 * MINUTE)
  } finally {
    sqlite.close()
  }
}

function resultRows(file: string) {
  const sqlite = new Database(file, { readonly: true })
  try {
    return sqlite
      .prepare("SELECT session_student_id AS sessionStudentId, score FROM session_results ORDER BY student_name")
      .all() as Array<{ sessionStudentId: string; score: number }>
  } finally {
    sqlite.close()
  }
}

async function loadGrading(file: string, queries: Array<ReadonlyArray<unknown>> = []) {
  vi.resetModules()
  vi.doMock("@teacher-exam/db", async () => await import("@teacher-exam/db/schema"))
  const [{ GradingService, GradingServiceLive }, { DbClient }, SqliteDrizzle, { SqliteClient }, schema] = await Promise
    .all([
      import("../grading-service"),
      import("../db"),
      import("@effect/sql-drizzle/Sqlite"),
      import("@effect/sql-sqlite-node"),
      import("@teacher-exam/db/schema")
    ])
  const dbLayer = Layer.effect(
    DbClient,
    Effect.map(
      SqliteDrizzle.makeWithConfig(
        {
          schema: schema as Record<string, unknown>,
          logger: { logQuery: (_query: string, params: ReadonlyArray<unknown>) => queries.push(params) }
        } as Parameters<typeof SqliteDrizzle.makeWithConfig>[0]
      ),
      (db) => db as never
    )
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })))
  return { GradingService, layer: GradingServiceLive.pipe(Layer.provideMerge(dbLayer)) }
}

describe("grading a closed session against SQLite", () => {
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), "teacher-exam-grading-"))
    filename = join(dir, "grading.sqlite")
    await applySqliteMigrations(filename)
    seed(filename)
  })

  it("stores exactly one result per student when the teacher grades twice at the same time", async () => {
    const { GradingService, layer } = await loadGrading(filename)
    const program = Effect.gen(function*() {
      const grading = yield* GradingService
      return yield* Effect.all(
        [grading.gradeSession("guru-1", "ses-1"), grading.gradeSession("guru-1", "ses-1")],
        { concurrency: "unbounded" }
      )
    })
    await Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(layer))))
    const again = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const grading = yield* GradingService
          return yield* grading.gradeSession("guru-1", "ses-1")
        }).pipe(Effect.provide(layer))
      )
    )

    expect(again).toEqual({ gradedCount: 0 })
    expect(resultRows(filename)).toEqual([
      { sessionStudentId: "ss-1", score: 100 },
      { sessionStudentId: "ss-2", score: 0 }
    ])
  })

  it("keeps a joined student who never saved an answer unscored while an earned zero stays 0", async () => {
    const { GradingService, layer } = await loadGrading(filename)
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const grading = yield* GradingService
          return yield* grading.gradeSession("guru-1", "ses-1")
        }).pipe(Effect.provide(layer))
      )
    )

    const rows = resultRows(filename)
    expect(rows.find((row) => row.sessionStudentId === "ss-3")).toBeUndefined()
    expect(rows.find((row) => row.sessionStudentId === "ss-2")).toEqual({ sessionStudentId: "ss-2", score: 0 })
  })
})

function seedClass(file: string, studentCount: number, questionCount: number) {
  const sqlite = new Database(file)
  try {
    sqlite.prepare(
      "INSERT INTO user (id, name, email, username) VALUES ('guru-2', 'Guru Dua', 'g2@example.test', 'guru2')"
    )
      .run()
    sqlite.prepare("INSERT INTO classes (id, user_id, name) VALUES ('cls-2', 'guru-2', '6B')").run()
    sqlite.prepare(
      "INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('exam-2', 'guru-2', 'UH Besar', 6, 'sedang', 'final')"
    ).run()
    const question = sqlite.prepare(
      "INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, type, status) VALUES (?, 'exam-2', ?, 'Soal', '1', '2', '3', '4', 'c', 'mcq_single', 'accepted')"
    )
    for (let q = 1; q <= questionCount; q++) question.run(`q2-${q}`, q)
    sqlite.prepare(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, duration_minutes, status) VALUES ('ses-2', 'exam-2', 'cls-2', 'BIG001', ?, ?, 30, 'closed')"
    ).run(NOW - 120 * MINUTE, NOW - 10 * MINUTE)
    const student = sqlite.prepare(
      "INSERT INTO session_students (id, session_id, student_name, token, joined_at, submitted_at, answers) VALUES (?, 'ses-2', ?, ?, ?, ?, ?)"
    )
    for (let i = 0; i < studentCount; i++) {
      const correct = i % (questionCount + 1)
      const answers: Record<string, unknown> = {}
      for (let q = 1; q <= questionCount; q++) {
        answers[`q2-${q}`] = { _tag: "mcq_single", answer: q <= correct ? "c" : "a" }
      }
      student.run(
        `big-${i}`,
        `Siswa ${i}`,
        `tok-big-${i}`,
        NOW - 60 * MINUTE,
        NOW - 30 * MINUTE,
        JSON.stringify(answers)
      )
    }
  } finally {
    sqlite.close()
  }
}

describe("grading nullable true_false answers against SQLite", () => {
  it("grades full boolean answers as correct and keeps null partial answers wrong", async () => {
    const dir = mkdtempSync(join(tmpdir(), "teacher-exam-grading-tf-"))
    const file = join(dir, "grading.sqlite")
    await applySqliteMigrations(file)
    const sqlite = new Database(file)
    try {
      sqlite.prepare(
        "INSERT INTO user (id, name, email, username) VALUES ('guru-3', 'Guru Tiga', 'g3@example.test', 'guru3')"
      )
        .run()
      sqlite.prepare("INSERT INTO classes (id, user_id, name) VALUES ('cls-3', 'guru-3', '5C')").run()
      sqlite.prepare(
        "INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('exam-3', 'guru-3', 'UH Benar Salah', 5, 'sedang', 'final')"
      ).run()
      const payload = JSON.stringify({
        statements: [
          { text: "Pernyataan 1", answer: true },
          { text: "Pernyataan 2", answer: false },
          { text: "Pernyataan 3", answer: true }
        ]
      })
      sqlite.prepare(
        "INSERT INTO questions (id, exam_id, number, text, type, payload, status) VALUES ('q-tf', 'exam-3', 1, 'Tentukan benar atau salah.', 'true_false', ?, 'accepted')"
      ).run(payload)
      sqlite.prepare(
        "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, duration_minutes, status) VALUES ('ses-tf', 'exam-3', 'cls-3', 'TF0001', ?, ?, 30, 'closed')"
      ).run(NOW - 120 * MINUTE, NOW - 10 * MINUTE)
      const student = sqlite.prepare(
        "INSERT INTO session_students (id, session_id, student_name, token, joined_at, submitted_at, answers) VALUES (?, 'ses-tf', ?, ?, ?, ?, ?)"
      )
      const rows = [
        ["tf-full", "Lengkap", JSON.stringify({ "q-tf": { _tag: "true_false", answers: [true, false, true] } })],
        ["tf-null", "Sebagian", JSON.stringify({ "q-tf": { _tag: "true_false", answers: [true, null, true] } })],
        ["tf-allnull", "Kosong", JSON.stringify({ "q-tf": { _tag: "true_false", answers: [null, null, null] } })]
      ] as const
      for (const [id, name, answers] of rows) {
        student.run(id, name, `tok-${id}`, NOW - 60 * MINUTE, NOW - 30 * MINUTE, answers)
      }
    } finally {
      sqlite.close()
    }

    const { GradingService, layer } = await loadGrading(file)
    const graded = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const grading = yield* GradingService
          return yield* grading.gradeSession("guru-3", "ses-tf")
        }).pipe(Effect.provide(layer))
      )
    )
    expect(graded).toEqual({ gradedCount: 3 })
    const reader = new Database(file, { readonly: true })
    try {
      const results = reader.prepare(
        "SELECT session_student_id AS id, correct_count AS correct, score FROM session_results WHERE session_id = 'ses-tf' ORDER BY session_student_id"
      ).all() as Array<{ id: string; correct: number; score: number }>
      expect(results).toEqual([
        { id: "tf-allnull", correct: 0, score: 0 },
        { id: "tf-full", correct: 1, score: 100 },
        { id: "tf-null", correct: 0, score: 0 }
      ])
    } finally {
      reader.close()
    }
  })
})

describe("grading a full class within D1 limits", () => {
  it("grades 100 students x 20 questions in 20 statements with at most 100 binds each", async () => {
    const dir = mkdtempSync(join(tmpdir(), "teacher-exam-grading-big-"))
    const file = join(dir, "grading.sqlite")
    await applySqliteMigrations(file)
    seedClass(file, 100, 20)
    const queries: Array<ReadonlyArray<unknown>> = []
    const { GradingService, layer } = await loadGrading(file, queries)

    const graded = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const grading = yield* GradingService
          return yield* grading.gradeSession("guru-2", "ses-2")
        }).pipe(Effect.provide(layer))
      )
    )

    expect(graded).toEqual({ gradedCount: 100 })
    expect(queries.length).toBe(20)
    expect(Math.max(...queries.map((params) => params.length))).toBeLessThanOrEqual(100)
    const sqlite = new Database(file, { readonly: true })
    const rows = sqlite.prepare(
      "SELECT session_student_id AS id, correct_count AS correct, total_count AS total, score FROM session_results WHERE session_id = 'ses-2'"
    ).all() as Array<{ id: string; correct: number; total: number; score: number }>
    sqlite.close()
    expect(rows).toHaveLength(100)
    const byId = new Map(rows.map((row) => [row.id, row]))
    expect(byId.get("big-0")).toMatchObject({ correct: 0, total: 20, score: 0 })
    expect(byId.get("big-7")).toMatchObject({ correct: 7, total: 20, score: 35 })
    expect(byId.get("big-20")).toMatchObject({ correct: 20, total: 20, score: 100 })
    expect(byId.get("big-41")).toMatchObject({ correct: 20, total: 20, score: 100 })
    expect(byId.get("big-99")).toMatchObject({ correct: 15, total: 20, score: 75 })
  })
})
