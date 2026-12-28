import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import Database from "better-sqlite3"
import { Effect, Either, Layer } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import type * as WriteBatchModule from "../../lib/write-batch"

const NOW = Date.now()
const V1 = 1_767_225_600_000
const V1_ISO = new Date(V1).toISOString()
const STALE_ISO = new Date(V1 - 1000).toISOString()
const ANSWERS = JSON.stringify({ "q-1": { _tag: "mcq_single", answer: "b" } })
const BREAKDOWN = JSON.stringify([{ questionId: "q-1", number: 1, type: "mcq_single", isCorrect: false }])

const raceWriter = vi.hoisted(() => ({
  file: undefined as string | undefined,
  beforeBatch: undefined as ((sqlite: Database.Database) => void) | undefined,
  runs: 0
}))

vi.mock("../../lib/write-batch", async (importOriginal) => {
  const actual = await importOriginal<typeof WriteBatchModule>()
  return {
    ...actual,
    writeBatch: (...args: Parameters<typeof actual.writeBatch>) =>
      Effect.zipRight(
        Effect.sync(() => {
          const beforeBatch = raceWriter.beforeBatch
          const file = raceWriter.file
          if (!beforeBatch || !file) return
          raceWriter.runs += 1
          const sqlite = new Database(file)
          try {
            beforeBatch(sqlite)
          } finally {
            sqlite.close()
          }
        }),
        actual.writeBatch(...args)
      )
  }
})

async function freshDb() {
  const file = join(mkdtempSync(join(tmpdir(), "teacher-exam-admin-manage-")), "admin.sqlite")
  await applySqliteMigrations(file)
  const sqlite = new Database(file)
  try {
    const run = (sql: string, ...params: Array<unknown>) => sqlite.prepare(sql).run(...params)
    run(
      "INSERT INTO user (id, name, email, username, email_verified, role, updated_at) VALUES ('owner', 'Admin', 'owner@synthetic.test', 'owner', 1, 'super_admin', ?)",
      V1
    )
    run(
      "INSERT INTO user (id, name, email, username, email_verified, school, updated_at) VALUES ('guru-1', 'Guru Satu', 'guru1@synthetic.test', 'guru1', 1, 'SD Lama', ?)",
      V1
    )
    run(
      "INSERT INTO account (id, account_id, provider_id, user_id, password) VALUES ('acc-guru-1', 'guru1@synthetic.test', 'credential', 'guru-1', 'hash-must-stay')"
    )
    run("INSERT INTO classes (id, user_id, name, updated_at) VALUES ('cls-1', 'guru-1', '5A', ?)", V1)
    run("INSERT INTO students (id, class_id, name) VALUES ('stu-sat', 'cls-1', 'Budi')")
    run("INSERT INTO students (id, class_id, name) VALUES ('stu-new', 'cls-1', 'Sari')")
    const exam = (id: string, title: string) =>
      run(
        "INSERT INTO exams (id, user_id, title, grade, difficulty, status, updated_at) VALUES (?, 'guru-1', ?, 5, 'sedang', 'final', ?)",
        id,
        title,
        V1
      )
    exam("exam-done", "UH IPAS")
    exam("exam-live", "UTS Live")
    exam("exam-fresh", "Draf Baru")
    exam("exam-free", "Belum Dijadwalkan")
    for (const examId of ["exam-done", "exam-live", "exam-fresh", "exam-free"]) {
      run(
        "INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, type, status) VALUES (?, ?, 1, '2 + 2 = ?', '3', '4', '5', '6', 'b', 'mcq_single', 'accepted')",
        examId === "exam-done" ? "q-1" : `${examId}-q1`,
        examId
      )
    }
    run(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status, updated_at) VALUES ('ses-done', 'exam-done', 'cls-1', 'DONE01', ?, ?, 'closed', ?)",
      NOW - 7_200_000,
      NOW - 3_600_000,
      V1
    )
    run(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status, updated_at) VALUES ('ses-live', 'exam-live', 'cls-1', 'LIVE01', ?, ?, 'open', ?)",
      NOW - 60_000,
      NOW + 3_600_000,
      V1
    )
    run(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status, updated_at) VALUES ('ses-later', 'exam-fresh', 'cls-1', 'LATE01', ?, ?, 'scheduled', ?)",
      NOW + 86_400_000,
      NOW + 90_000_000,
      V1
    )
    run(
      "INSERT INTO session_students (id, session_id, student_id, student_name, token, submitted_at, answers) VALUES ('ss-1', 'ses-done', 'stu-sat', 'Budi', 'tok', ?, ?)",
      NOW - 5_000_000,
      ANSWERS
    )
    run(
      "INSERT INTO session_results (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count, graded_status, answers, graded_at, updated_at) VALUES ('res-1', 'ss-1', 'ses-done', 'exam-done', 'Budi', 0, 0, 1, 'auto', ?, ?, ?)",
      BREAKDOWN,
      NOW - 3_000_000,
      V1
    )
    run(
      "INSERT INTO exam_templates (id, user_id, name, description, config, updated_at) VALUES ('tpl-1', 'guru-1', 'Template UTS', NULL, '{}', ?)",
      V1
    )
    run(
      "INSERT INTO pdf_uploads (id, user_id, file_name, file_size, storage_key, status) VALUES ('pdf-1', 'guru-1', 'materi.pdf', 10, 'pdf/guru-1/pdf-1.pdf', 'ready')"
    )
    run("UPDATE exams SET pdf_upload_id = 'pdf-1' WHERE id = 'exam-fresh'")
  } finally {
    sqlite.close()
  }
  return file
}

function query<T>(file: string, sql: string): Array<T> {
  const sqlite = new Database(file, { readonly: true })
  try {
    return sqlite.prepare(sql).all() as Array<T>
  } finally {
    sqlite.close()
  }
}

async function loadManage(file: string, beforeBatch?: (sqlite: Database.Database) => void) {
  vi.resetModules()
  vi.doMock("@teacher-exam/db", async () => await import("@teacher-exam/db/schema"))
  raceWriter.file = beforeBatch ? file : undefined
  raceWriter.beforeBatch = beforeBatch
  raceWriter.runs = 0
  const [manage, { DbClient }, SqliteDrizzle, { SqliteClient }, schema, { ObjectStorage }, classService] = await Promise
    .all([
      import("../admin-manage-service"),
      import("../db"),
      import("@effect/sql-drizzle/Sqlite"),
      import("@effect/sql-sqlite-node"),
      import("@teacher-exam/db/schema"),
      import("../object-storage"),
      import("../class-service")
    ])
  const deletedKeys: Array<string> = []
  const storage = Layer.succeed(ObjectStorage, {
    putObject: () => Effect.void,
    getObject: () => Effect.die(new Error("not used")),
    requireObject: () => Effect.void,
    deleteObject: (key: string) => Effect.sync(() => void deletedKeys.push(key))
  })
  const dbLayer = Layer.effect(
    DbClient,
    Effect.map(
      SqliteDrizzle.makeWithConfig(
        { schema: schema as Record<string, unknown> } as Parameters<
          typeof SqliteDrizzle.makeWithConfig
        >[0]
      ),
      (db) => db as never
    )
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })))
  const layer = Layer.mergeAll(
    manage.AdminManageServiceLive.pipe(Layer.provideMerge(dbLayer)),
    classService.ClassServiceLive.pipe(Layer.provide(dbLayer)),
    storage
  )
  const run = <A, E>(f: (svc: typeof manage.AdminManageService.Service) => Effect.Effect<A, E, never>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const svc = yield* manage.AdminManageService
          return yield* Effect.either(f(svc))
        }).pipe(Effect.provide(layer))
      )
    )
  const teacher = <A, E>(f: (svc: typeof classService.ClassService.Service) => Effect.Effect<A, E, never>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const svc = yield* classService.ClassService
          return yield* Effect.either(f(svc))
        }).pipe(Effect.provide(layer))
      )
    )
  const runWithStorage = <A, E>(
    f: (svc: typeof manage.AdminManageService.Service) => Effect.Effect<A, E, typeof ObjectStorage.Service | never>
  ) => run((svc) => f(svc) as Effect.Effect<A, E, never>)
  return { run, runWithStorage, teacher, deletedKeys, beforeBatchRuns: () => raceWriter.runs }
}

type Audit = { action: string; actor: string; target: string; detail: string | null }
const audit = (file: string) =>
  query<Audit>(
    file,
    "SELECT action, actor_user_id AS actor, target_id AS target, detail FROM admin_audit_log ORDER BY created_at, rowid"
  )
const tag = (result: Either.Either<unknown, unknown>) =>
  Either.isLeft(result) ? (result.left as { _tag: string })._tag : "ok"

describe("super admin edits a teacher profile", () => {
  it("changes name, school and address only, and audits the old values", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)
    const authBefore = query(file, "SELECT * FROM account")

    const result = await run((svc) =>
      svc.updateTeacher("owner", "guru-1", {
        expectedUpdatedAt: V1_ISO,
        name: "Guru Satu Baru",
        school: "SD Baru",
        schoolAddress: "Jl. Melati 1"
      })
    )

    expect(tag(result)).toBe("ok")
    expect(query(file, "SELECT name, email, role, username, school, school_address FROM user WHERE id = 'guru-1'"))
      .toEqual([{
        name: "Guru Satu Baru",
        email: "guru1@synthetic.test",
        role: "teacher",
        username: "guru1",
        school: "SD Baru",
        school_address: "Jl. Melati 1"
      }])
    expect(query(file, "SELECT * FROM account")).toEqual(authBefore)
    const rows = audit(file)
    expect(rows.map((r) => [r.action, r.actor, r.target])).toEqual([["user.update", "owner", "guru-1"]])
    expect(JSON.parse(rows[0]?.detail ?? "{}")).toMatchObject({ before: { name: "Guru Satu", school: "SD Lama" } })
  })

  it("rejects a stale edit without writing or auditing", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.updateTeacher("owner", "guru-1", {
        expectedUpdatedAt: STALE_ISO,
        name: "X",
        school: null,
        schoolAddress: null
      })
    )

    expect(tag(result)).toBe("AdminStaleEdit")
    expect(query(file, "SELECT name FROM user WHERE id = 'guru-1'")).toEqual([{ name: "Guru Satu" }])
    expect(audit(file)).toEqual([])
  })

  it("does not edit the super admin from the management panel", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.updateTeacher("owner", "owner", { expectedUpdatedAt: V1_ISO, name: "X", school: null, schoolAddress: null })
    )

    expect(tag(result)).toBe("AdminTargetNotFound")
    expect(query(file, "SELECT name FROM user WHERE id = 'owner'")).toEqual([{ name: "Admin" }])
  })
})

describe("super admin edits exam content", () => {
  const examInput = {
    expectedUpdatedAt: V1_ISO,
    title: "UH IPAS (revisi)",
    instructions: "Kerjakan sendiri.",
    schoolName: null,
    academicYear: "2026/2027",
    examType: "TKA",
    examDate: null,
    semester: null
  }

  it("updates exam metadata after the session closed and keeps the owner", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) => svc.updateExam("owner", "exam-done", examInput))

    expect(tag(result)).toBe("ok")
    expect(query(file, "SELECT title, instructions, user_id FROM exams WHERE id = 'exam-done'")).toEqual([
      { title: "UH IPAS (revisi)", instructions: "Kerjakan sendiri.", user_id: "guru-1" }
    ])
    expect(audit(file).map((r) => r.action)).toEqual(["exam.update"])
  })

  it("refuses to change an exam while its session is active", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) => svc.updateExam("owner", "exam-live", examInput))

    expect(result).toEqual(Either.left(expect.objectContaining({ _tag: "AdminEditLocked", lock: "active_session" })))
    expect(query(file, "SELECT title FROM exams WHERE id = 'exam-live'")).toEqual([{ title: "UTS Live" }])
    expect(audit(file)).toEqual([])
  })

  it("edits a question with the teacher merge rules when nobody attempted the exam", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.updateQuestion("owner", "exam-free-q1", {
        expectedUpdatedAt: V1_ISO,
        changes: { text: "3 + 3 = ?", options: { a: "5", b: "6", c: "7", d: "8" }, correct: "b" }
      })
    )

    expect(tag(result)).toBe("ok")
    expect(query(file, "SELECT text, option_b, correct_answer FROM questions WHERE id = 'exam-free-q1'")).toEqual([
      { text: "3 + 3 = ?", option_b: "6", correct_answer: "b" }
    ])
    expect(query<{ updated_at: number }>(file, "SELECT updated_at FROM exams WHERE id = 'exam-free'")[0]?.updated_at)
      .toBeGreaterThan(V1)
    expect(audit(file).map((r) => [r.action, r.target])).toEqual([["question.update", "exam-free-q1"]])
  })

  it("freezes questions once a student attempted the exam", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.updateQuestion("owner", "q-1", { expectedUpdatedAt: V1_ISO, changes: { correct: "a" } })
    )

    expect(result).toEqual(Either.left(expect.objectContaining({ _tag: "AdminEditLocked", lock: "attempts" })))
    expect(query(file, "SELECT correct_answer FROM questions WHERE id = 'q-1'")).toEqual([{ correct_answer: "b" }])
    expect(audit(file)).toEqual([])
  })

  it("freezes questions while a scheduled session waits to open", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.updateQuestion("owner", "exam-fresh-q1", { expectedUpdatedAt: V1_ISO, changes: { text: "Baru?" } })
    )

    expect(result).toEqual(Either.left(expect.objectContaining({ _tag: "AdminEditLocked", lock: "active_session" })))
  })

  it("rejects a question edit against a stale exam version", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.updateQuestion("owner", "exam-free-q1", { expectedUpdatedAt: STALE_ISO, changes: { text: "Baru?" } })
    )

    expect(tag(result)).toBe("AdminStaleEdit")
    expect(query(file, "SELECT text FROM questions WHERE id = 'exam-free-q1'")).toEqual([{ text: "2 + 2 = ?" }])
  })
})

describe("super admin manages a roster", () => {
  it("renames the class and adds and renames students", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    expect(
      tag(await run((svc) => svc.updateClass("owner", "cls-1", { expectedUpdatedAt: V1_ISO, name: "5B", grade: 5 })))
    )
      .toBe("ok")
    const v2 = new Date(query<{ v: number }>(file, "SELECT updated_at AS v FROM classes WHERE id = 'cls-1'")[0]?.v ?? 0)
      .toISOString()
    expect(
      tag(
        await run((svc) => svc.addStudent("owner", "cls-1", { expectedUpdatedAt: v2, name: "Tono", identifier: "N-9" }))
      )
    ).toBe("ok")
    const v3 = new Date(query<{ v: number }>(file, "SELECT updated_at AS v FROM classes WHERE id = 'cls-1'")[0]?.v ?? 0)
      .toISOString()
    expect(
      tag(
        await run((svc) =>
          svc.updateStudent("owner", "cls-1", "stu-new", { expectedUpdatedAt: v3, name: "Sari Ayu", identifier: null })
        )
      )
    ).toBe("ok")

    expect(query(file, "SELECT name, grade, user_id FROM classes WHERE id = 'cls-1'")).toEqual([
      { name: "5B", grade: 5, user_id: "guru-1" }
    ])
    expect(query(file, "SELECT id, name, identifier FROM students WHERE class_id = 'cls-1' ORDER BY name")).toEqual([
      { id: "stu-sat", name: "Budi", identifier: null },
      { id: "stu-new", name: "Sari Ayu", identifier: null },
      expect.objectContaining({ name: "Tono", identifier: "N-9" })
    ])
    expect(audit(file).map((r) => r.action)).toEqual(["class.update", "student.add", "student.update"])
  })

  it("keeps a student whose answers are on record", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.removeStudent("owner", "cls-1", "stu-sat", { expectedUpdatedAt: V1_ISO, confirm: "Budi" })
    )

    expect(result).toEqual(Either.left(expect.objectContaining({ _tag: "AdminEditLocked", lock: "attempts" })))
    expect(query(file, "SELECT id FROM session_students WHERE id = 'ss-1'")).toEqual([{ id: "ss-1" }])
    expect(query(file, "SELECT id FROM students WHERE id = 'stu-sat'")).toEqual([{ id: "stu-sat" }])
  })

  it("removes a student without answers after the typed name", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const wrong = await run((svc) =>
      svc.removeStudent("owner", "cls-1", "stu-new", { expectedUpdatedAt: V1_ISO, confirm: "sari" })
    )
    const ok = await run((svc) =>
      svc.removeStudent("owner", "cls-1", "stu-new", { expectedUpdatedAt: V1_ISO, confirm: "Sari" })
    )

    expect(tag(wrong)).toBe("AdminConfirmationMismatch")
    expect(tag(ok)).toBe("ok")
    expect(query(file, "SELECT id FROM students WHERE id = 'stu-new'")).toEqual([])
    expect(audit(file).map((r) => [r.action, r.target])).toEqual([["student.remove", "stu-new"]])
  })
})

describe("super admin corrects a grade", () => {
  it("changes the score, keeps the original submission and audits the previous grade", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.correctGrade("owner", "res-1", { expectedUpdatedAt: V1_ISO, score: 100, reason: "Kunci nomor 1 salah" })
    )

    expect(tag(result)).toBe("ok")
    expect(query(file, "SELECT score, correct_count, graded_status, answers FROM session_results WHERE id = 'res-1'"))
      .toEqual([{ score: 100, correct_count: 0, graded_status: "manual", answers: BREAKDOWN }])
    expect(query(file, "SELECT answers FROM session_students WHERE id = 'ss-1'")).toEqual([{ answers: ANSWERS }])
    const rows = audit(file)
    expect(rows.map((r) => [r.action, r.actor, r.target])).toEqual([["result.correct", "owner", "res-1"]])
    expect(JSON.parse(rows[0]?.detail ?? "{}")).toMatchObject({
      before: { score: 0, gradedStatus: "auto" },
      after: { score: 100 },
      reason: "Kunci nomor 1 salah"
    })
  })

  it("rejects a correction based on a stale grade", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    const result = await run((svc) =>
      svc.correctGrade("owner", "res-1", { expectedUpdatedAt: STALE_ISO, score: 100, reason: "Kunci nomor 1 salah" })
    )

    expect(tag(result)).toBe("AdminStaleEdit")
    expect(query(file, "SELECT score, graded_status FROM session_results WHERE id = 'res-1'")).toEqual([
      { score: 0, graded_status: "auto" }
    ])
    expect(audit(file)).toEqual([])
  })
})

describe("super admin manages templates, materials and sessions", () => {
  it("renames a template and deletes it after the typed name", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)

    expect(
      tag(
        await run((svc) =>
          svc.updateTemplate("owner", "tpl-1", { expectedUpdatedAt: V1_ISO, name: "Template UAS", description: "Baru" })
        )
      )
    ).toBe("ok")
    const v2 = new Date(query<{ v: number }>(file, "SELECT updated_at AS v FROM exam_templates")[0]?.v ?? 0)
      .toISOString()
    expect(
      tag(await run((svc) => svc.deleteTemplate("owner", "tpl-1", { expectedUpdatedAt: v2, confirm: "Template UAS" })))
    ).toBe("ok")

    expect(query(file, "SELECT id FROM exam_templates")).toEqual([])
    expect(audit(file).map((r) => r.action)).toEqual(["template.update", "template.delete"])
  })

  it("soft-deletes a material, keeps linked exams and removes the stored file", async () => {
    const file = await freshDb()
    const { deletedKeys, runWithStorage } = await loadManage(file)

    const first = await runWithStorage((svc) => svc.deleteMaterial("owner", "pdf-1", "materi.pdf"))
    const again = await runWithStorage((svc) => svc.deleteMaterial("owner", "pdf-1", "materi.pdf"))

    expect(tag(first)).toBe("ok")
    expect(tag(again)).toBe("AdminTargetNotFound")
    expect(query<{ deleted: number }>(file, "SELECT deleted_at IS NOT NULL AS deleted FROM pdf_uploads")).toEqual([
      { deleted: 1 }
    ])
    expect(query(file, "SELECT pdf_upload_id FROM exams WHERE id = 'exam-fresh'")).toEqual([{ pdf_upload_id: "pdf-1" }])
    expect(deletedKeys).toEqual(["pdf/guru-1/pdf-1.pdf"])
    expect(audit(file).map((r) => r.action)).toEqual(["material.delete"])
  })

  it("reschedules a session that has not opened and refuses an open one", async () => {
    const file = await freshDb()
    const { run } = await loadManage(file)
    const opensAt = new Date(NOW + 2 * 86_400_000).toISOString()
    const closesAt = new Date(NOW + 2 * 86_400_000 + 3_600_000).toISOString()

    const ok = await run((svc) =>
      svc.rescheduleSession("owner", "ses-later", { expectedUpdatedAt: V1_ISO, opensAt, closesAt })
    )
    const open = await run((svc) =>
      svc.rescheduleSession("owner", "ses-live", { expectedUpdatedAt: V1_ISO, opensAt, closesAt })
    )
    const backwards = await run((svc) =>
      svc.rescheduleSession("owner", "ses-later", { expectedUpdatedAt: V1_ISO, opensAt: closesAt, closesAt: opensAt })
    )
    const past = await run((svc) =>
      svc.rescheduleSession("owner", "ses-later", {
        expectedUpdatedAt: V1_ISO,
        opensAt: new Date(NOW - 60_000).toISOString(),
        closesAt
      })
    )

    expect(tag(ok)).toBe("ok")
    expect(open).toEqual(Either.left(expect.objectContaining({ _tag: "AdminEditLocked", lock: "active_session" })))
    expect(tag(backwards)).toBe("AdminInvalidInput")
    expect(tag(past)).toBe("AdminInvalidInput")
    expect(query(file, "SELECT opens_at, closes_at FROM exam_sessions WHERE id = 'ses-later'")).toEqual([
      { opens_at: Date.parse(opensAt), closes_at: Date.parse(closesAt) }
    ])
    expect(audit(file).map((r) => r.action)).toEqual(["session.reschedule"])
  })
})

describe("a write that races another change between the read and the batch", () => {
  const SAME_MS = NOW + 10_000

  it("lands no question edit when a concurrent write stamped the exam with the same millisecond", async () => {
    vi.spyOn(Date, "now").mockReturnValue(SAME_MS)
    try {
      const file = await freshDb()
      const { beforeBatchRuns, run } = await loadManage(file, (sqlite) => {
        sqlite.prepare("UPDATE exams SET updated_at = ? WHERE id = 'exam-free'").run(SAME_MS)
      })

      const result = await run((svc) =>
        svc.updateQuestion("owner", "exam-free-q1", {
          expectedUpdatedAt: V1_ISO,
          changes: { text: "Diubah diam-diam" }
        })
      )

      expect(beforeBatchRuns()).toBe(1)
      expect(tag(result)).toBe("AdminStaleEdit")
      expect(query(file, "SELECT text FROM questions WHERE id = 'exam-free-q1'")).toEqual([{ text: "2 + 2 = ?" }])
      expect(audit(file)).toEqual([])
    } finally {
      vi.restoreAllMocks()
    }
  })

  it("renames no student when a concurrent roster write stamped the class with the same millisecond", async () => {
    vi.spyOn(Date, "now").mockReturnValue(SAME_MS)
    try {
      const file = await freshDb()
      const { beforeBatchRuns, run } = await loadManage(file, (sqlite) => {
        sqlite.prepare("UPDATE classes SET updated_at = ? WHERE id = 'cls-1'").run(SAME_MS)
      })

      const result = await run((svc) =>
        svc.updateStudent("owner", "cls-1", "stu-new", {
          expectedUpdatedAt: V1_ISO,
          name: "Sari Baru",
          identifier: null
        })
      )

      expect(beforeBatchRuns()).toBe(1)
      expect(tag(result)).toBe("AdminStaleEdit")
      expect(query(file, "SELECT name FROM students WHERE id = 'stu-new'")).toEqual([{ name: "Sari" }])
      expect(audit(file)).toEqual([])
    } finally {
      vi.restoreAllMocks()
    }
  })

  it("keeps a student who joins a session after the admin opened the roster", async () => {
    vi.spyOn(Date, "now").mockReturnValue(SAME_MS)
    try {
      const file = await freshDb()
      const { beforeBatchRuns, run } = await loadManage(file, (sqlite) => {
        sqlite.prepare(
          "INSERT INTO session_students (id, session_id, student_id, student_name, token) VALUES ('ss-race', 'ses-done', 'stu-new', 'Sari', 'tok-race')"
        ).run()
        sqlite.prepare("UPDATE classes SET updated_at = ? WHERE id = 'cls-1'").run(SAME_MS)
      })

      const result = await run((svc) =>
        svc.removeStudent("owner", "cls-1", "stu-new", { expectedUpdatedAt: V1_ISO, confirm: "Sari" })
      )

      expect(beforeBatchRuns()).toBe(1)
      expect(result).toEqual(Either.left(expect.objectContaining({ _tag: "AdminEditLocked", lock: "attempts" })))
      expect(query(file, "SELECT id FROM students WHERE id = 'stu-new'")).toEqual([{ id: "stu-new" }])
      expect(query(file, "SELECT id FROM session_students WHERE id = 'ss-race'")).toEqual([{ id: "ss-race" }])
      expect(audit(file)).toEqual([])
    } finally {
      vi.restoreAllMocks()
    }
  })

  it("refuses an exam edit when a session opens after the read, without an audit row", async () => {
    const file = await freshDb()
    const { beforeBatchRuns, run } = await loadManage(file, (sqlite) => {
      sqlite.prepare(
        "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status, updated_at) VALUES ('ses-race', 'exam-free', 'cls-1', 'RACE01', ?, ?, 'open', ?)"
      ).run(NOW - 1000, NOW + 3_600_000, V1)
    })

    const result = await run((svc) =>
      svc.updateExam("owner", "exam-free", {
        expectedUpdatedAt: V1_ISO,
        title: "Judul Baru",
        instructions: null,
        schoolName: null,
        academicYear: null,
        examType: "TKA",
        examDate: null,
        semester: null
      })
    )

    expect(beforeBatchRuns()).toBe(1)
    expect(result).toEqual(Either.left(expect.objectContaining({ _tag: "AdminEditLocked", lock: "active_session" })))
    expect(query(file, "SELECT title FROM exams WHERE id = 'exam-free'")).toEqual([{ title: "Belum Dijadwalkan" }])
    expect(audit(file)).toEqual([])
  })

  it("rejects a grade correction when a teacher regraded after the read", async () => {
    const file = await freshDb()
    const { beforeBatchRuns, run } = await loadManage(file, (sqlite) => {
      sqlite.prepare("UPDATE session_results SET score = 55, updated_at = ? WHERE id = 'res-1'").run(V1 + 5)
    })

    const result = await run((svc) =>
      svc.correctGrade("owner", "res-1", { expectedUpdatedAt: V1_ISO, score: 100, reason: "Kunci nomor 1 salah" })
    )

    expect(beforeBatchRuns()).toBe(1)
    expect(tag(result)).toBe("AdminStaleEdit")
    expect(query(file, "SELECT score FROM session_results WHERE id = 'res-1'")).toEqual([{ score: 55 }])
    expect(audit(file)).toEqual([])
  })
})

describe("a teacher changes the roster the admin has open", () => {
  it("rejects the admin's stale student edit after the teacher added students, and keeps the teacher's students", async () => {
    const file = await freshDb()
    const { run, teacher } = await loadManage(file)

    const added = await teacher((svc) =>
      svc.bulkCreateStudents("guru-1", "cls-1", { students: [{ name: "Tono", identifier: "NIS-9" }] })
    )
    const result = await run((svc) =>
      svc.updateStudent("owner", "cls-1", "stu-new", { expectedUpdatedAt: V1_ISO, name: "Sari Baru", identifier: null })
    )

    expect(tag(added)).toBe("ok")
    expect(Either.isRight(added) ? added.right.map((s) => s.name) : []).toEqual(["Tono"])
    expect(tag(result)).toBe("AdminStaleEdit")
    expect(query(file, "SELECT name FROM students WHERE class_id = 'cls-1' ORDER BY name")).toEqual([
      { name: "Budi" },
      { name: "Sari" },
      { name: "Tono" }
    ])
    expect(audit(file)).toEqual([])
  })

  it("rejects the admin's stale add after the teacher removed a student, and the removal stands", async () => {
    const file = await freshDb()
    const { run, teacher } = await loadManage(file)

    const removed = await teacher((svc) => svc.removeStudent("guru-1", "cls-1", "stu-new"))
    const result = await run((svc) =>
      svc.addStudent("owner", "cls-1", { expectedUpdatedAt: V1_ISO, name: "Sari", identifier: null })
    )

    expect(tag(removed)).toBe("ok")
    expect(tag(result)).toBe("AdminStaleEdit")
    expect(query(file, "SELECT name FROM students WHERE class_id = 'cls-1' ORDER BY name")).toEqual([{ name: "Budi" }])
    expect(audit(file)).toEqual([])
  })

  it("lets the admin edit again from the version that includes the teacher's change", async () => {
    const file = await freshDb()
    const { run, teacher } = await loadManage(file)

    await teacher((svc) => svc.bulkCreateStudents("guru-1", "cls-1", { students: [{ name: "Tono" }] }))
    const [fresh] = query<{ updated_at: number }>(file, "SELECT updated_at FROM classes WHERE id = 'cls-1'")
    const result = await run((svc) =>
      svc.updateStudent("owner", "cls-1", "stu-new", {
        expectedUpdatedAt: new Date(fresh!.updated_at).toISOString(),
        name: "Sari Baru",
        identifier: null
      })
    )

    expect(fresh!.updated_at).toBeGreaterThan(V1)
    expect(tag(result)).toBe("ok")
    expect(audit(file).map((r) => r.action)).toEqual(["student.update"])
  })
})
