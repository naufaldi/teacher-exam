import { account, examTemplates, pdfUploads } from "@teacher-exam/db/schema"
import type { TestApp } from "../../__test__/sqlite-test-app"

export const HOUR = 3_600_000
export const V1 = 1_767_225_600_000
export const iso = (ms: number) => new Date(ms).toISOString()
export const v1 = iso(V1)
export const later = { opensAt: iso(Date.now() + 48 * HOUR), closesAt: iso(Date.now() + 49 * HOUR) }
export const answers = { q: { _tag: "mcq_single", answer: "b" } }
export const breakdown = [{ questionId: "q", number: 1, type: "mcq_single", isCorrect: false }]

const failure = (status: number, body: object) => ({ status, body })
export const missing = (target: string) =>
  failure(404, { _tag: "ApiNotFound", error: `${target} not found`, code: "NOT_FOUND" })
export const conflict = (error: string) => failure(409, { _tag: "ApiConflict", error })
export const invalid = (error: string) =>
  failure(422, { _tag: "ApiValidationError422NoDetails", error, code: "VALIDATION_ERROR" })
export const mismatch = (expected: string) => invalid(`Konfirmasi tidak cocok: ketik ${expected}`)
export const stale = conflict("Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi.")
export const activeLock = conflict("Sesi ujian sedang aktif atau terjadwal, jadi perubahan ini ditolak.")
export const attemptsLock = conflict("Sudah ada jawaban siswa, jadi perubahan ini ditolak agar nilai tetap sah.")

export const edits = {
  user: { name: "Guru Baru", school: "SD Baru", schoolAddress: "Jl. Melati 1" },
  exam: {
    title: "Revisi",
    instructions: "Kerjakan sendiri.",
    schoolName: null,
    academicYear: "2026/2027",
    examType: "TKA",
    examDate: null,
    semester: null
  },
  question: { changes: { text: "3 + 3 = ?", options: { a: "5", b: "6", c: "7", d: "8" }, correct: "b" } },
  class: { name: "5B", grade: 5 },
  student: { name: "Tono", identifier: "N-9" },
  template: { name: "UAS", description: "Baru" },
  grade: { score: 100, reason: "Kunci nomor 1 salah" }
}

/** Every versioned management edit on the seeded data: path, payload, missing target and audited action. */
export const versioned: Array<[string, object, string, string]> = [
  ["users/teacher/update", edits.user, "user teacher", "user.update"],
  ["exams/exam/update", edits.exam, "exam exam", "exam.update"],
  ["questions/q/update", edits.question, "question q", "question.update"],
  ["classes/cls/update", edits.class, "class cls", "class.update"],
  ["classes/cls/students", edits.student, "class cls", "student.add"],
  ["classes/cls/students/stu/update", edits.student, "student stu", "student.update"],
  ["classes/cls/students/stu/delete", { confirm: "Sari" }, "student stu", "student.remove"],
  ["templates/tpl/update", edits.template, "template tpl", "template.update"],
  ["templates/tpl/delete", { confirm: "UTS" }, "template tpl", "template.delete"],
  ["sessions/soon/reschedule", later, "session soon", "session.reschedule"],
  ["results/res/correct", edits.grade, "result res", "result.correct"]
]

const tables = [
  "user",
  "account",
  "exams",
  "questions",
  "classes",
  "students",
  "exam_sessions",
  "session_students",
  "session_results",
  "exam_templates",
  "pdf_uploads",
  "admin_audit_log"
]

/**
 * Seeds the API with a super admin and one teacher's data, all stamped at version `v1`.
 * `exam` is free to edit, `done` was attempted by student `sat`, and `planned` has the scheduled session `soon`.
 */
export function adminApp(app: TestApp) {
  const { seed } = app
  const updatedAt = new Date(V1)
  seed.superAdmin()
  app.store.exec(`UPDATE user SET updated_at = ${V1}; UPDATE user SET school = 'SD Lama' WHERE id = 'teacher'`)
  app.insert(account, { id: "acc", accountId: "teacher", providerId: "credential", userId: "teacher", password: "h" })
  app.insert(pdfUploads, {
    id: "pdf",
    userId: "teacher",
    fileName: "materi.pdf",
    fileSize: 10,
    storageKey: "pdf/materi.pdf",
    status: "ready",
    extractedText: "private content",
    pageCount: 2
  })
  app.insert(examTemplates, { id: "tpl", userId: "teacher", name: "UTS", config: {}, updatedAt })
  seed.class({ id: "cls", updatedAt })
  seed.student({ id: "sat", classId: "cls" })
  seed.student({ id: "stu", classId: "cls", name: "Sari" })
  seed.exam({ id: "exam", title: "UH", status: "final", updatedAt })
  seed.exam({ id: "done", status: "final", isPublic: true, bankedAt: updatedAt, updatedAt })
  seed.exam({ id: "planned", status: "final", pdfUploadId: "pdf", updatedAt })
  seed.question({ id: "q", examId: "exam" })
  seed.question({ id: "q-done", examId: "done" })
  seed.question({ id: "q-planned", examId: "planned" })
  const past = { opensAt: new Date(Date.now() - 2 * HOUR), closesAt: new Date(Date.now() - HOUR) }
  seed.session({ id: "past", examId: "done", classId: "cls", status: "closed", ...past, updatedAt })
  seed.session({
    id: "soon",
    examId: "planned",
    classId: "cls",
    sessionCode: "SOON01",
    status: "scheduled",
    opensAt: new Date(Date.now() + 24 * HOUR),
    closesAt: new Date(Date.now() + 25 * HOUR),
    updatedAt
  })
  seed.attempt({ id: "att", sessionId: "past", studentId: "sat", submittedAt: past.opensAt, answers })
  seed.result({
    id: "res",
    sessionStudentId: "att",
    sessionId: "past",
    examId: "done",
    score: 0,
    correctCount: 0,
    answers: breakdown,
    gradedAt: updatedAt,
    updatedAt
  })

  const send = async (method: string, path: string, json?: unknown, who: string | null = "admin") => {
    const { body, status } = await app.call(method, `/admin/${path}`, json, { as: who })
    return { status, body }
  }
  return {
    ...app,
    send,
    read: async (path: string) => (await send("GET", path)).body,
    act: (path: string, json?: unknown) => send("POST", path, json),
    edit: (path: string, json: object, expectedUpdatedAt = v1) => send("POST", path, { expectedUpdatedAt, ...json }),
    version: (table: string, id: string) => iso(app.row(`SELECT updated_at AS v FROM ${table} WHERE id = ?`, id).v),
    audit: () =>
      app.rows("SELECT * FROM admin_audit_log ORDER BY created_at, rowid").map((row) => ({
        ...row,
        detail: row.detail === null ? null : JSON.parse(row.detail)
      })),
    actions: () => app.rows("SELECT action FROM admin_audit_log ORDER BY created_at, rowid").map((r) => r.action),
    snapshot: () => tables.map((table) => app.rows(`SELECT * FROM ${table} ORDER BY rowid`))
  }
}

export type AdminApp = ReturnType<typeof adminApp>
