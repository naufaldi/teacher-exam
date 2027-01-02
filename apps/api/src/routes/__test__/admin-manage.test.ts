import { Effect } from "effect"
import { existsSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"
import type * as WriteBatch from "../../api/lib/write-batch"
import {
  activeLock,
  type AdminApp,
  adminApp,
  answers,
  attemptsLock,
  breakdown,
  edits,
  HOUR,
  invalid,
  iso,
  later,
  mismatch,
  missing,
  stale,
  V1,
  v1,
  versioned
} from "./admin-helpers"

const race = vi.hoisted(() => ({ before: undefined as (() => void) | undefined }))

vi.mock("../../api/lib/write-batch", async (importOriginal) => {
  const actual = await importOriginal<typeof WriteBatch>()
  return {
    ...actual,
    writeBatch: (...args: Parameters<typeof actual.writeBatch>) =>
      Effect.zipRight(
        Effect.sync(() => {
          const before = race.before
          race.before = undefined
          before?.()
        }),
        actual.writeBatch(...args)
      )
  }
})

afterEach(() => {
  race.before = undefined
  vi.restoreAllMocks()
})

const ok = { status: 204, body: undefined }
const outdated = iso(V1 - 1000)
const names = (app: AdminApp) => app.rows("SELECT name FROM students ORDER BY name").map((r) => r.name)

it.each(versioned)(
  "%s rejects missing and stale targets, then applies and audits once",
  async (path, json, target, action) => {
    const app = adminApp(createTestApp())
    const [type, id] = target.split(" ")
    const before = app.snapshot()
    expect(await app.edit(path.replace(new RegExp(`/${id}(/|$)`), "/nope$1"), json)).toEqual(missing(`${type} nope`))
    expect(await app.edit(path, json, outdated)).toEqual(stale)
    expect(await app.edit(path, json, "not-a-date")).toEqual(stale)
    expect(app.snapshot()).toEqual(before)

    expect(await app.edit(path, json)).toEqual(ok)
    expect(app.audit()).toMatchObject([{ action, actor_user_id: "admin", detail: expect.any(Object) }])
    expect((await app.read("audit")).items[0].detail).toEqual(app.audit()[0].detail)
  }
)

it("edits a teacher's profile but never their sign-in, role or the super admin", async () => {
  const app = adminApp(createTestApp())
  const accounts = app.rows("SELECT * FROM account")
  const path = "users/teacher/update"
  for (const extra of [{ email: "attacker@example.invalid" }, { role: "super_admin" }]) {
    expect((await app.edit(path, { ...edits.user, ...extra })).status).toBe(400)
  }
  expect(await app.edit("users/admin/update", edits.user)).toEqual(missing("user admin"))
  expect(app.row("SELECT name FROM user WHERE id = 'admin'").name).toBe("admin")
  expect(app.audit()).toEqual([])

  expect(await app.edit(path, edits.user)).toEqual(ok)
  expect(app.row("SELECT name, email, role, username, school, school_address FROM user WHERE id = 'teacher'"))
    .toEqual({
      name: "Guru Baru",
      email: "synthetic@example.invalid",
      role: "teacher",
      username: "test",
      school: "SD Baru",
      school_address: "Jl. Melati 1"
    })
  expect(app.rows("SELECT * FROM account")).toEqual(accounts)
  expect(app.audit()).toMatchObject([{
    target_id: "teacher",
    detail: { before: { name: "Test", school: "SD Lama", schoolAddress: null }, after: edits.user }
  }])
})

it("edits exam content only while no session or attempt locks it", async () => {
  const app = adminApp(createTestApp())
  const before = app.snapshot()
  expect(await app.edit("exams/planned/update", edits.exam)).toEqual(activeLock)
  expect(await app.edit("questions/q-planned/update", edits.question)).toEqual(activeLock)
  expect(await app.edit("questions/q-done/update", { changes: { correct: "a" } })).toEqual(attemptsLock)
  expect(await app.edit("questions/q/update", { changes: {} })).toEqual(invalid("Tidak ada perubahan soal"))
  expect(app.snapshot()).toEqual(before)

  expect(await app.edit("exams/done/update", edits.exam)).toEqual(ok)
  expect((await app.read("exams/done")).exam).toMatchObject({ ...edits.exam, ownerId: "teacher" })
  expect(await app.edit("questions/q/update", edits.question)).toEqual(ok)
  expect(app.row("SELECT text, option_b, correct_answer FROM questions WHERE id = 'q'"))
    .toEqual({ text: "3 + 3 = ?", option_b: "6", correct_answer: "b" })
  expect(Date.parse(app.version("exams", "exam"))).toBeGreaterThan(V1)
  expect(app.audit()).toMatchObject([
    { target_label: "Revisi", detail: { before: { title: "Ujian" }, after: edits.exam } },
    {
      target_id: "q",
      target_label: "UH · soal 1",
      detail: { examId: "exam", before: { text: "2 + 2 = ?" }, changes: edits.question.changes }
    }
  ])
})

it("manages a roster and keeps students with answers", async () => {
  const app = adminApp(createTestApp())
  const next = () => app.version("classes", "cls")
  const remove = "classes/cls/students/stu/delete"
  expect(await app.edit("classes/cls/students/sat/delete", { confirm: "Budi" })).toEqual(attemptsLock)
  expect(await app.edit(remove, { confirm: "sari" })).toEqual(mismatch("nama siswa"))
  app.seed.class({ id: "elsewhere" })
  expect(await app.edit("classes/elsewhere/students/stu/update", edits.student)).toEqual(missing("student stu"))
  expect(app.audit()).toEqual([])

  expect(await app.edit("classes/cls/update", edits.class)).toEqual(ok)
  expect(await app.edit("classes/cls/students", edits.student, next())).toEqual(ok)
  expect(await app.edit("classes/cls/students/stu/update", { name: "Sari Ayu", identifier: null }, next()))
    .toEqual(ok)
  expect(app.row("SELECT name, grade, user_id FROM classes WHERE id = 'cls'"))
    .toEqual({ name: "5B", grade: 5, user_id: "teacher" })
  expect(app.rows("SELECT name, identifier FROM students ORDER BY name")).toEqual([
    { name: "Budi", identifier: null },
    { name: "Sari Ayu", identifier: null },
    edits.student
  ])
  expect(await app.edit(remove, { confirm: "Sari Ayu" }, next())).toEqual(ok)
  expect(names(app)).toEqual(["Budi", "Tono"])
  expect(app.actions()).toEqual(["class.update", "student.add", "student.update", "student.remove"])
})

it("rejects roster edits made stale by the teacher until the admin reloads", async () => {
  const app = adminApp(createTestApp())
  const added = await app.post("/classes/cls/students", { students: [{ name: "Tono", identifier: "NIS-9" }] })
  expect(added.body).toMatchObject([{ name: "Tono" }])
  expect(await app.edit("classes/cls/students/stu/update", edits.student)).toEqual(stale)
  expect(names(app)).toEqual(["Budi", "Sari", "Tono"])

  const seen = app.version("classes", "cls")
  expect((await app.del(`/classes/cls/students/${added.body[0].id}`)).status).toBe(204)
  expect(await app.edit("classes/cls/students", edits.student, seen)).toEqual(stale)
  expect(names(app)).toEqual(["Budi", "Sari"])
  expect(app.audit()).toEqual([])

  const fresh = (await app.read("classes")).items[0].updatedAt
  expect(await app.edit("classes/cls/students/stu/update", edits.student, fresh)).toEqual(ok)
  expect(app.actions()).toEqual(["student.update"])
})

it("corrects a grade, keeps the original submission and audits the previous grade", async () => {
  const app = adminApp(createTestApp())
  expect(await app.edit("results/res/correct", edits.grade)).toEqual(ok)
  expect(app.row("SELECT score, correct_count, graded_status, answers FROM session_results"))
    .toEqual({ score: 100, correct_count: 0, graded_status: "manual", answers: JSON.stringify(breakdown) })
  expect(app.row("SELECT answers FROM session_students").answers).toBe(JSON.stringify(answers))
  expect(app.audit()).toMatchObject([{
    target_id: "res",
    detail: {
      sessionId: "past",
      examId: "done",
      before: { score: 0, gradedStatus: "auto", gradedAt: v1 },
      after: { score: 100, gradedStatus: "manual" },
      reason: edits.grade.reason
    }
  }])
})

it("renames and deletes a template", async () => {
  const app = adminApp(createTestApp())
  expect(await app.edit("templates/tpl/update", edits.template)).toEqual(ok)
  expect((await app.read("templates")).items).toMatchObject([{ ...edits.template, ownerId: "teacher" }])
  const seen = app.version("exam_templates", "tpl")
  expect(await app.edit("templates/tpl/delete", { confirm: "UTS" }, seen)).toEqual(mismatch("nama template"))
  expect(await app.edit("templates/tpl/delete", { confirm: "UAS" }, seen)).toEqual(ok)
  expect(app.rows("SELECT id FROM exam_templates")).toEqual([])
  expect(app.actions()).toEqual(["template.update", "template.delete"])
})

it("soft-deletes a material, keeps linked exams and removes the stored file", async () => {
  const app = adminApp(createTestApp())
  const key = `admin-test-${crypto.randomUUID()}.pdf`
  const file = join(dirname(app.store.name), key)
  vi.stubEnv("UPLOAD_DIR", dirname(file))
  writeFileSync(file, "pdf")
  app.store.prepare("UPDATE pdf_uploads SET storage_key = ?").run(key)
  try {
    expect(await app.act("materials/pdf/delete", { confirm: "materi.pdf" })).toEqual(ok)
    expect(existsSync(file)).toBe(false)
  } finally {
    vi.unstubAllEnvs()
  }
  expect((await app.read("materials")).items).toMatchObject([{ id: "pdf", deleted: true }])
  expect(app.row("SELECT pdf_upload_id AS p FROM exams WHERE id = 'planned'").p).toBe("pdf")
  expect(app.audit()).toMatchObject([{ detail: { ownerId: "teacher", fileSize: 10, storageKey: key } }])
})

it("reschedules only a session that has not opened, to a valid future window", async () => {
  const app = adminApp(createTestApp())
  const move = (window: object, id = "soon") => app.edit(`sessions/${id}/reschedule`, window)
  expect(await move(later, "past")).toEqual(activeLock)
  expect(await move({ ...later, opensAt: "besok" })).toEqual(invalid("Tanggal sesi tidak valid"))
  expect(await move({ ...later, opensAt: iso(Date.now() - HOUR) }))
    .toEqual(invalid("Waktu buka harus di masa depan"))
  expect(await move({ opensAt: later.closesAt, closesAt: later.opensAt }))
    .toEqual(invalid("Waktu tutup harus setelah waktu buka"))
  expect(app.audit()).toEqual([])

  expect(await move(later)).toEqual(ok)
  expect(app.row("SELECT opens_at, closes_at FROM exam_sessions WHERE id = 'soon'"))
    .toEqual({ opens_at: Date.parse(later.opensAt), closes_at: Date.parse(later.closesAt) })
  expect(app.audit()).toMatchObject([{ target_label: "SOON01", detail: { after: later } }])
})

const sameMs = Date.now() + 10_000
const joinSession = (student: string) =>
  `INSERT INTO session_students (id, session_id, student_id, student_name, token)
   VALUES ('raced', 'past', '${student}', 'X', 'raced')`
const races: Array<[string, string, object, string, object]> = [
  [
    "an exam stamped in the same millisecond",
    "questions/q/update",
    edits.question,
    `UPDATE exams SET updated_at = ${sameMs} WHERE id = 'exam'`,
    stale
  ],
  [
    "a class stamped in the same millisecond",
    "classes/cls/students/stu/update",
    edits.student,
    `UPDATE classes SET updated_at = ${sameMs} WHERE id = 'cls'`,
    stale
  ],
  [
    "a student joining a session",
    "classes/cls/students/stu/delete",
    { confirm: "Sari" },
    `${joinSession("stu")}; UPDATE classes SET updated_at = ${sameMs} WHERE id = 'cls'`,
    attemptsLock
  ],
  [
    "a session opening",
    "exams/exam/update",
    edits.exam,
    "UPDATE exam_sessions SET exam_id = 'exam' WHERE id = 'soon'",
    activeLock
  ],
  [
    "a first attempt",
    "questions/q/update",
    edits.question,
    "UPDATE exam_sessions SET exam_id = 'exam' WHERE id = 'past'",
    attemptsLock
  ],
  [
    "a teacher regrading",
    "results/res/correct",
    edits.grade,
    `UPDATE session_results SET score = 55, updated_at = ${V1 + 5}`,
    stale
  ],
  [
    "a session opening before its reschedule",
    "sessions/soon/reschedule",
    later,
    "UPDATE exam_sessions SET status = 'open' WHERE id = 'soon'",
    activeLock
  ],
  [
    "a material deleted meanwhile",
    "materials/pdf/delete",
    { confirm: "materi.pdf" },
    "UPDATE pdf_uploads SET deleted_at = 1",
    missing("material pdf")
  ]
]

it.each(races)("writes and audits nothing after %s between read and write", async (_, path, json, sql, expected) => {
  const app = adminApp(createTestApp())
  vi.spyOn(Date, "now").mockReturnValue(sameMs)
  let raced: unknown
  race.before = () => {
    app.store.exec(sql)
    raced = app.snapshot()
  }
  expect(await app.edit(path, json)).toEqual(expected)
  expect(race.before).toBeUndefined()
  expect(app.snapshot()).toEqual(raced)
  expect(app.audit()).toEqual([])
})

it("rolls back the change when its audit row fails", async () => {
  const app = adminApp(createTestApp())
  const before = app.snapshot()
  app.store.exec(
    "CREATE TRIGGER refuse BEFORE INSERT ON admin_audit_log BEGIN SELECT RAISE(ABORT, 'synthetic'); END"
  )
  expect((await app.edit("users/teacher/update", edits.user)).status).toBe(500)
  expect(app.snapshot()).toEqual(before)
})
