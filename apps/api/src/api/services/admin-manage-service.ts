import { SqlClient } from "@effect/sql/SqlClient"
import {
  adminAuditLog,
  classes,
  exams,
  examSessions,
  examTemplates,
  pdfUploads,
  questions,
  sessionResults,
  sessionStudents,
  students,
  user
} from "@teacher-exam/db"
import type {
  AdminCorrectGradeInput,
  AdminEditLock,
  AdminRescheduleSessionInput,
  AdminStudentInput,
  AdminUpdateClassInput,
  AdminUpdateExamInput,
  AdminUpdateQuestionInput,
  AdminUpdateTeacherInput,
  AdminUpdateTemplateInput,
  AdminVersionedConfirmInput
} from "@teacher-exam/shared"
import { and, eq, isNull, type SQL, sql } from "drizzle-orm"
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core"
import { Context, Data, Effect, Layer } from "effect"
import { examEditLocks } from "../../lib/admin-edit-lock"
import { buildQuestionUpdate, hasQuestionChanges } from "../../lib/question-update"
import type { ApiDatabaseError } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { writeBatch } from "../lib/write-batch"
import { AdminConfirmationMismatch, AdminTargetNotFound } from "./admin-service"
import { DbClient } from "./db"
import { ObjectStorage } from "./object-storage"

export class AdminStaleEdit extends Data.TaggedError("AdminStaleEdit")<{ targetType: string; id: string }> {}

export class AdminEditLocked extends Data.TaggedError("AdminEditLocked")<{
  lock: Exclude<AdminEditLock, "none">
}> {}

export class AdminInvalidInput extends Data.TaggedError("AdminInvalidInput")<{ message: string }> {}

type Db<A, E = never> = Effect.Effect<A, E | ApiDatabaseError>
type Edit<E = never> = Db<void, AdminTargetNotFound | AdminStaleEdit | E>

export interface AdminManageServiceApi {
  readonly updateTeacher: (actorId: string, id: string, input: AdminUpdateTeacherInput) => Edit
  readonly updateExam: (actorId: string, id: string, input: AdminUpdateExamInput) => Edit<AdminEditLocked>
  readonly updateQuestion: (
    actorId: string,
    id: string,
    input: AdminUpdateQuestionInput
  ) => Edit<AdminEditLocked | AdminInvalidInput>
  readonly updateClass: (actorId: string, id: string, input: AdminUpdateClassInput) => Edit
  readonly addStudent: (actorId: string, classId: string, input: AdminStudentInput) => Edit
  readonly updateStudent: (actorId: string, classId: string, studentId: string, input: AdminStudentInput) => Edit
  readonly removeStudent: (
    actorId: string,
    classId: string,
    studentId: string,
    input: AdminVersionedConfirmInput
  ) => Edit<AdminEditLocked | AdminConfirmationMismatch>
  readonly updateTemplate: (actorId: string, id: string, input: AdminUpdateTemplateInput) => Edit
  readonly deleteTemplate: (
    actorId: string,
    id: string,
    input: AdminVersionedConfirmInput
  ) => Edit<AdminConfirmationMismatch>
  readonly deleteMaterial: (
    actorId: string,
    id: string,
    confirm: string
  ) => Effect.Effect<void, AdminTargetNotFound | AdminConfirmationMismatch | ApiDatabaseError, ObjectStorage>
  readonly rescheduleSession: (
    actorId: string,
    id: string,
    input: AdminRescheduleSessionInput
  ) => Edit<AdminEditLocked | AdminInvalidInput>
  readonly correctGrade: (actorId: string, resultId: string, input: AdminCorrectGradeInput) => Edit
}

export class AdminManageService extends Context.Tag("AdminManageService")<
  AdminManageService,
  AdminManageServiceApi
>() {}

interface AuditInput {
  readonly actorId: string
  readonly action: string
  readonly targetType: string
  readonly targetId: string
  readonly targetLabel: string
  readonly detail: Record<string, unknown>
}

function parseVersion(value: string): number | null {
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

function ms(value: Date | null | undefined): number | null {
  return value instanceof Date ? value.getTime() : null
}

export const AdminManageServiceLive = Layer.effect(
  AdminManageService,
  Effect.gen(function*() {
    const db = yield* DbClient
    const sqlClient = yield* SqlClient
    const provide = <A, E, R>(effect: Effect.Effect<A, E, R | DbClient | SqlClient>) =>
      effect.pipe(Effect.provideService(DbClient, db), Effect.provideService(SqlClient, sqlClient)) as Effect.Effect<
        A,
        E,
        Exclude<R, DbClient | SqlClient>
      >

    const auditWhenChanged = (table: SQLiteTable, idColumn: SQLiteColumn, rowId: string, audit: AuditInput) =>
      db.insert(adminAuditLog).select(
        db.select({
          id: sql<string>`${crypto.randomUUID()}`.as("id"),
          actorUserId: sql<string>`${audit.actorId}`.as("actor_user_id"),
          action: sql<string>`${audit.action}`.as("action"),
          targetType: sql<string>`${audit.targetType}`.as("target_type"),
          targetId: sql<string>`${audit.targetId}`.as("target_id"),
          targetLabel: sql<string>`${audit.targetLabel}`.as("target_label"),
          detail: sql<string>`${JSON.stringify(audit.detail)}`.as("detail"),
          createdAt: sql<number>`${Date.now()}`.as("created_at")
        })
          .from(table)
          .where(and(eq(idColumn, rowId), sql`changes() = 1`))
      )

    const expectVersion = (current: Date, expected: string, targetType: string, id: string) =>
      Effect.gen(function*() {
        const version = parseVersion(expected)
        if (version === null || version !== current.getTime()) {
          return yield* Effect.fail(new AdminStaleEdit({ targetType, id }))
        }
        return version
      })

    const confirmVersion = (
      read: Effect.Effect<ReadonlyArray<{ v: Date }>, ApiDatabaseError, DbClient>,
      nowMs: number,
      targetType: string,
      id: string
    ) =>
      Effect.gen(function*() {
        const rows = yield* read
        if (ms(rows[0]?.v) !== nowMs) return yield* Effect.fail(new AdminStaleEdit({ targetType, id }))
      })

    const nextVersion = (previous: number) => Math.max(Date.now(), previous + 1)

    const updateTeacher: AdminManageServiceApi["updateTeacher"] = (actorId, id, input) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(
          db.select().from(user).where(and(eq(user.id, id), eq(user.role, "teacher"))).limit(1)
        )
        const target = rows[0]
        if (!target) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "user", id }))
        const version = yield* expectVersion(target.updatedAt, input.expectedUpdatedAt, "user", id)
        const now = nextVersion(version)
        yield* writeBatch([
          db.update(user)
            .set({
              name: input.name,
              school: input.school,
              schoolAddress: input.schoolAddress,
              updatedAt: new Date(now)
            })
            .where(and(eq(user.id, id), eq(user.role, "teacher"), eq(user.updatedAt, new Date(version)))),
          auditWhenChanged(user, user.id, id, {
            actorId,
            action: "user.update",
            targetType: "user",
            targetId: id,
            targetLabel: target.email,
            detail: {
              before: { name: target.name, school: target.school, schoolAddress: target.schoolAddress },
              after: { name: input.name, school: input.school, schoolAddress: input.schoolAddress }
            }
          })
        ])
        yield* confirmVersion(
          runDb(db.select({ v: user.updatedAt }).from(user).where(eq(user.id, id))),
          now,
          "user",
          id
        )
      }))

    const findExam = (id: string) =>
      Effect.gen(function*() {
        const rows = yield* runDb(db.select().from(exams).where(eq(exams.id, id)).limit(1))
        const exam = rows[0]
        if (!exam) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "exam", id }))
        return exam
      })

    const noActiveSession = (nowMs: number) =>
      sql`not exists (select 1 from "exam_sessions" where "exam_sessions"."exam_id" = "exams"."id" and "exam_sessions"."status" != 'closed' and "exam_sessions"."closes_at" > ${nowMs})`
    const noAttempts = () =>
      sql`not exists (select 1 from "session_students" inner join "exam_sessions" on "exam_sessions"."id" = "session_students"."session_id" where "exam_sessions"."exam_id" = "exams"."id")`

    const examOutcome = (id: string, now: number, kind: "exam" | "question") =>
      Effect.gen(function*() {
        const rows = yield* runDb(db.select({ v: exams.updatedAt }).from(exams).where(eq(exams.id, id)))
        if (ms(rows[0]?.v) === now) return
        const locks = yield* examEditLocks(id)
        const lock = kind === "exam" ? locks.examLock : locks.questionLock
        if (lock !== "none") return yield* Effect.fail(new AdminEditLocked({ lock }))
        return yield* Effect.fail(new AdminStaleEdit({ targetType: "exam", id }))
      })

    const updateExam: AdminManageServiceApi["updateExam"] = (actorId, id, input) =>
      provide(Effect.gen(function*() {
        const exam = yield* findExam(id)
        const { examLock } = yield* examEditLocks(id)
        if (examLock !== "none") return yield* Effect.fail(new AdminEditLocked({ lock: examLock }))
        const version = yield* expectVersion(exam.updatedAt, input.expectedUpdatedAt, "exam", id)
        const now = nextVersion(version)
        const after = {
          title: input.title,
          instructions: input.instructions,
          schoolName: input.schoolName,
          academicYear: input.academicYear,
          examType: input.examType,
          examDate: input.examDate,
          semester: input.semester
        }
        yield* writeBatch([
          db.update(exams)
            .set({ ...after, updatedAt: new Date(now) })
            .where(and(eq(exams.id, id), eq(exams.updatedAt, new Date(version)), noActiveSession(Date.now()))),
          auditWhenChanged(exams, exams.id, id, {
            actorId,
            action: "exam.update",
            targetType: "exam",
            targetId: id,
            targetLabel: input.title,
            detail: {
              before: {
                title: exam.title,
                instructions: exam.instructions,
                schoolName: exam.schoolName,
                academicYear: exam.academicYear,
                examType: exam.examType,
                examDate: exam.examDate,
                semester: exam.semester
              },
              after
            }
          })
        ])
        yield* examOutcome(id, now, "exam")
      }))

    const updateQuestion: AdminManageServiceApi["updateQuestion"] = (actorId, id, input) =>
      provide(Effect.gen(function*() {
        if (!hasQuestionChanges(input.changes)) {
          return yield* Effect.fail(new AdminInvalidInput({ message: "Tidak ada perubahan soal" }))
        }
        const rows = yield* runDb(db.select().from(questions).where(eq(questions.id, id)).limit(1))
        const question = rows[0]
        if (!question) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "question", id }))
        const exam = yield* findExam(question.examId)
        const { questionLock } = yield* examEditLocks(exam.id)
        if (questionLock !== "none") return yield* Effect.fail(new AdminEditLocked({ lock: questionLock }))
        const version = yield* expectVersion(exam.updatedAt, input.expectedUpdatedAt, "exam", exam.id)
        const now = nextVersion(version)
        const updateData = buildQuestionUpdate(question, input.changes)
        yield* writeBatch([
          db.update(exams)
            .set({ updatedAt: new Date(now) })
            .where(
              and(
                eq(exams.id, exam.id),
                eq(exams.updatedAt, new Date(version)),
                noActiveSession(Date.now()),
                noAttempts()
              )
            ),
          auditWhenChanged(exams, exams.id, exam.id, {
            actorId,
            action: "question.update",
            targetType: "question",
            targetId: id,
            targetLabel: `${exam.title} · soal ${question.number}`,
            detail: {
              examId: exam.id,
              before: {
                text: question.text,
                type: question.type,
                optionA: question.optionA,
                optionB: question.optionB,
                optionC: question.optionC,
                optionD: question.optionD,
                correctAnswer: question.correctAnswer,
                payload: question.payload,
                status: question.status
              },
              changes: input.changes
            }
          }),
          db.update(questions)
            .set(updateData)
            .where(and(
              eq(questions.id, id),
              sql`exists (select 1 from "exams" where "exams"."id" = ${exam.id} and "exams"."updated_at" = ${now})`
            ))
        ])
        yield* examOutcome(exam.id, now, "question")
      }))

    const findClass = (id: string) =>
      Effect.gen(function*() {
        const rows = yield* runDb(db.select().from(classes).where(eq(classes.id, id)).limit(1))
        const cls = rows[0]
        if (!cls) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "class", id }))
        return cls
      })

    const findStudent = (classId: string, studentId: string) =>
      Effect.gen(function*() {
        const rows = yield* runDb(
          db.select().from(students).where(and(eq(students.id, studentId), eq(students.classId, classId))).limit(1)
        )
        const student = rows[0]
        if (!student) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "student", id: studentId }))
        return student
      })

    const classVersionIs = (classId: string, now: number) =>
      sql`exists (select 1 from "classes" where "classes"."id" = ${classId} and "classes"."updated_at" = ${now})`

    const rosterWrite = (
      cls: typeof classes.$inferSelect,
      expected: string,
      audit: Omit<AuditInput, "actorId"> & { readonly actorId: string },
      write: (now: number) => Parameters<typeof writeBatch>[0][number],
      bumpGuard?: SQL
    ) =>
      Effect.gen(function*() {
        const version = yield* expectVersion(cls.updatedAt, expected, "class", cls.id)
        const now = nextVersion(version)
        yield* writeBatch([
          db.update(classes)
            .set({ updatedAt: new Date(now) })
            .where(and(eq(classes.id, cls.id), eq(classes.updatedAt, new Date(version)), bumpGuard)),
          auditWhenChanged(classes, classes.id, cls.id, audit),
          write(now)
        ])
        return now
      })

    const updateClass: AdminManageServiceApi["updateClass"] = (actorId, id, input) =>
      provide(Effect.gen(function*() {
        const cls = yield* findClass(id)
        const version = yield* expectVersion(cls.updatedAt, input.expectedUpdatedAt, "class", id)
        const now = nextVersion(version)
        yield* writeBatch([
          db.update(classes)
            .set({ name: input.name, grade: input.grade, updatedAt: new Date(now) })
            .where(and(eq(classes.id, id), eq(classes.updatedAt, new Date(version)))),
          auditWhenChanged(classes, classes.id, id, {
            actorId,
            action: "class.update",
            targetType: "class",
            targetId: id,
            targetLabel: input.name,
            detail: { before: { name: cls.name, grade: cls.grade }, after: { name: input.name, grade: input.grade } }
          })
        ])
        yield* confirmVersion(
          runDb(db.select({ v: classes.updatedAt }).from(classes).where(eq(classes.id, id))),
          now,
          "class",
          id
        )
      }))

    const confirmClass = (id: string, now: number) =>
      confirmVersion(
        runDb(db.select({ v: classes.updatedAt }).from(classes).where(eq(classes.id, id))),
        now,
        "class",
        id
      )

    const addStudent: AdminManageServiceApi["addStudent"] = (actorId, classId, input) =>
      provide(Effect.gen(function*() {
        const cls = yield* findClass(classId)
        const studentId = crypto.randomUUID()
        const now = yield* rosterWrite(
          cls,
          input.expectedUpdatedAt,
          {
            actorId,
            action: "student.add",
            targetType: "student",
            targetId: studentId,
            targetLabel: `${input.name} · ${cls.name}`,
            detail: { classId, after: { name: input.name, identifier: input.identifier } }
          },
          (version) =>
            db.insert(students).select(
              db.select({
                id: sql<string>`${studentId}`.as("id"),
                classId: classes.id,
                name: sql<string>`${input.name}`.as("name"),
                identifier: sql<string | null>`${input.identifier}`.as("identifier"),
                createdAt: sql<number>`${version}`.as("created_at")
              }).from(classes).where(and(eq(classes.id, classId), eq(classes.updatedAt, new Date(version))))
            )
        )
        yield* confirmClass(classId, now)
      }))

    const updateStudent: AdminManageServiceApi["updateStudent"] = (actorId, classId, studentId, input) =>
      provide(Effect.gen(function*() {
        const cls = yield* findClass(classId)
        const student = yield* findStudent(classId, studentId)
        const now = yield* rosterWrite(
          cls,
          input.expectedUpdatedAt,
          {
            actorId,
            action: "student.update",
            targetType: "student",
            targetId: studentId,
            targetLabel: `${input.name} · ${cls.name}`,
            detail: {
              classId,
              before: { name: student.name, identifier: student.identifier },
              after: { name: input.name, identifier: input.identifier }
            }
          },
          (version) =>
            db.update(students)
              .set({ name: input.name, identifier: input.identifier })
              .where(and(eq(students.id, studentId), eq(students.classId, classId), classVersionIs(classId, version)))
        )
        yield* confirmClass(classId, now)
      }))

    const studentHasSubmissions = (studentId: string) =>
      Effect.map(
        runDb(
          db.select({ id: sessionStudents.id }).from(sessionStudents).where(eq(sessionStudents.studentId, studentId))
            .limit(1)
        ),
        (rows) => rows.length > 0
      )

    const removeStudent: AdminManageServiceApi["removeStudent"] = (actorId, classId, studentId, input) =>
      provide(Effect.gen(function*() {
        const cls = yield* findClass(classId)
        const student = yield* findStudent(classId, studentId)
        if (yield* studentHasSubmissions(studentId)) {
          return yield* Effect.fail(new AdminEditLocked({ lock: "attempts" }))
        }
        if (input.confirm.trim() !== student.name.trim()) {
          return yield* Effect.fail(new AdminConfirmationMismatch({ expected: "nama siswa" }))
        }
        const now = yield* rosterWrite(
          cls,
          input.expectedUpdatedAt,
          {
            actorId,
            action: "student.remove",
            targetType: "student",
            targetId: studentId,
            targetLabel: `${student.name} · ${cls.name}`,
            detail: { classId, before: { name: student.name, identifier: student.identifier } }
          },
          (version) =>
            db.delete(students)
              .where(and(eq(students.id, studentId), eq(students.classId, classId), classVersionIs(classId, version))),
          sql`not exists (select 1 from "session_students" where "session_students"."student_id" = ${studentId})`
        )
        const rows = yield* runDb(db.select({ v: classes.updatedAt }).from(classes).where(eq(classes.id, classId)))
        if (ms(rows[0]?.v) === now) return
        if (yield* studentHasSubmissions(studentId)) {
          return yield* Effect.fail(new AdminEditLocked({ lock: "attempts" }))
        }
        return yield* Effect.fail(new AdminStaleEdit({ targetType: "class", id: classId }))
      }))

    const findTemplate = (id: string) =>
      Effect.gen(function*() {
        const rows = yield* runDb(db.select().from(examTemplates).where(eq(examTemplates.id, id)).limit(1))
        const template = rows[0]
        if (!template) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "template", id }))
        return template
      })

    const updateTemplate: AdminManageServiceApi["updateTemplate"] = (actorId, id, input) =>
      provide(Effect.gen(function*() {
        const template = yield* findTemplate(id)
        const version = yield* expectVersion(template.updatedAt, input.expectedUpdatedAt, "template", id)
        const now = nextVersion(version)
        yield* writeBatch([
          db.update(examTemplates)
            .set({ name: input.name, description: input.description, updatedAt: new Date(now) })
            .where(and(eq(examTemplates.id, id), eq(examTemplates.updatedAt, new Date(version)))),
          auditWhenChanged(examTemplates, examTemplates.id, id, {
            actorId,
            action: "template.update",
            targetType: "template",
            targetId: id,
            targetLabel: input.name,
            detail: {
              before: { name: template.name, description: template.description },
              after: { name: input.name, description: input.description }
            }
          })
        ])
        yield* confirmVersion(
          runDb(db.select({ v: examTemplates.updatedAt }).from(examTemplates).where(eq(examTemplates.id, id))),
          now,
          "template",
          id
        )
      }))

    const deleteTemplate: AdminManageServiceApi["deleteTemplate"] = (actorId, id, input) =>
      provide(Effect.gen(function*() {
        const template = yield* findTemplate(id)
        if (input.confirm.trim() !== template.name.trim()) {
          return yield* Effect.fail(new AdminConfirmationMismatch({ expected: "nama template" }))
        }
        const version = yield* expectVersion(template.updatedAt, input.expectedUpdatedAt, "template", id)
        yield* writeBatch([
          db.update(examTemplates)
            .set({ updatedAt: new Date(version) })
            .where(and(eq(examTemplates.id, id), eq(examTemplates.updatedAt, new Date(version)))),
          auditWhenChanged(examTemplates, examTemplates.id, id, {
            actorId,
            action: "template.delete",
            targetType: "template",
            targetId: id,
            targetLabel: template.name,
            detail: { before: { name: template.name, ownerId: template.userId, usageCount: template.usageCount } }
          }),
          db.delete(examTemplates).where(and(eq(examTemplates.id, id), eq(examTemplates.updatedAt, new Date(version))))
        ])
        const left = yield* runDb(
          db.select({ id: examTemplates.id }).from(examTemplates).where(eq(examTemplates.id, id))
        )
        if (left.length > 0) return yield* Effect.fail(new AdminStaleEdit({ targetType: "template", id }))
      }))

    const deleteMaterial: AdminManageServiceApi["deleteMaterial"] = (actorId, id, confirm) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(
          db.select().from(pdfUploads).where(and(eq(pdfUploads.id, id), isNull(pdfUploads.deletedAt))).limit(1)
        )
        const upload = rows[0]
        if (!upload) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "material", id }))
        if (confirm.trim() !== upload.fileName.trim()) {
          return yield* Effect.fail(new AdminConfirmationMismatch({ expected: "nama file" }))
        }
        const deletedAt = Date.now()
        yield* writeBatch([
          db.update(pdfUploads)
            .set({ deletedAt: new Date(deletedAt) })
            .where(and(eq(pdfUploads.id, id), isNull(pdfUploads.deletedAt))),
          auditWhenChanged(pdfUploads, pdfUploads.id, id, {
            actorId,
            action: "material.delete",
            targetType: "material",
            targetId: id,
            targetLabel: upload.fileName,
            detail: { ownerId: upload.userId, fileSize: upload.fileSize, storageKey: upload.storageKey }
          })
        ])
        const after = yield* runDb(db.select({ v: pdfUploads.deletedAt }).from(pdfUploads).where(eq(pdfUploads.id, id)))
        if (ms(after[0]?.v) !== deletedAt) {
          return yield* Effect.fail(new AdminTargetNotFound({ targetType: "material", id }))
        }
        const storage = yield* ObjectStorage
        yield* storage.deleteObject(upload.storageKey).pipe(
          Effect.catchAll((error) => Effect.logWarning("admin material file cleanup failed", error.message))
        )
      }))

    const rescheduleSession: AdminManageServiceApi["rescheduleSession"] = (actorId, id, input) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(db.select().from(examSessions).where(eq(examSessions.id, id)).limit(1))
        const session = rows[0]
        if (!session) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "session", id }))
        const nowMs = Date.now()
        if (session.status !== "scheduled" || session.opensAt.getTime() <= nowMs) {
          return yield* Effect.fail(new AdminEditLocked({ lock: "active_session" }))
        }
        const opensAt = parseVersion(input.opensAt)
        const closesAt = parseVersion(input.closesAt)
        if (opensAt === null || closesAt === null) {
          return yield* Effect.fail(new AdminInvalidInput({ message: "Tanggal sesi tidak valid" }))
        }
        if (closesAt <= opensAt) {
          return yield* Effect.fail(new AdminInvalidInput({ message: "Waktu tutup harus setelah waktu buka" }))
        }
        const version = yield* expectVersion(session.updatedAt, input.expectedUpdatedAt, "session", id)
        const now = nextVersion(version)
        yield* writeBatch([
          db.update(examSessions)
            .set({ opensAt: new Date(opensAt), closesAt: new Date(closesAt), updatedAt: new Date(now) })
            .where(and(
              eq(examSessions.id, id),
              eq(examSessions.updatedAt, new Date(version)),
              eq(examSessions.status, "scheduled"),
              sql`${examSessions.opensAt} > ${nowMs}`
            )),
          auditWhenChanged(examSessions, examSessions.id, id, {
            actorId,
            action: "session.reschedule",
            targetType: "session",
            targetId: id,
            targetLabel: session.sessionCode,
            detail: {
              before: { opensAt: session.opensAt.toISOString(), closesAt: session.closesAt.toISOString() },
              after: { opensAt: new Date(opensAt).toISOString(), closesAt: new Date(closesAt).toISOString() }
            }
          })
        ])
        const after = yield* runDb(
          db.select({ v: examSessions.updatedAt, status: examSessions.status, opensAt: examSessions.opensAt })
            .from(examSessions).where(eq(examSessions.id, id))
        )
        const current = after[0]
        if (ms(current?.v) === now) return
        if (current && (current.status !== "scheduled" || current.opensAt.getTime() <= Date.now())) {
          return yield* Effect.fail(new AdminEditLocked({ lock: "active_session" }))
        }
        return yield* Effect.fail(new AdminStaleEdit({ targetType: "session", id }))
      }))

    const correctGrade: AdminManageServiceApi["correctGrade"] = (actorId, resultId, input) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(db.select().from(sessionResults).where(eq(sessionResults.id, resultId)).limit(1))
        const result = rows[0]
        if (!result) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "result", id: resultId }))
        const version = yield* expectVersion(result.updatedAt, input.expectedUpdatedAt, "result", resultId)
        const now = nextVersion(version)
        yield* writeBatch([
          db.update(sessionResults)
            .set({ score: input.score, gradedStatus: "manual", gradedAt: new Date(now), updatedAt: new Date(now) })
            .where(and(eq(sessionResults.id, resultId), eq(sessionResults.updatedAt, new Date(version)))),
          auditWhenChanged(sessionResults, sessionResults.id, resultId, {
            actorId,
            action: "result.correct",
            targetType: "result",
            targetId: resultId,
            targetLabel: result.studentName,
            detail: {
              sessionId: result.sessionId,
              examId: result.examId,
              before: {
                score: result.score,
                gradedStatus: result.gradedStatus,
                gradedAt: result.gradedAt?.toISOString() ?? null
              },
              after: { score: input.score, gradedStatus: "manual" },
              reason: input.reason
            }
          })
        ])
        yield* confirmVersion(
          runDb(db.select({ v: sessionResults.updatedAt }).from(sessionResults).where(eq(sessionResults.id, resultId))),
          now,
          "result",
          resultId
        )
      }))

    return {
      updateTeacher,
      updateExam,
      updateQuestion,
      updateClass,
      addStudent,
      updateStudent,
      removeStudent,
      updateTemplate,
      deleteTemplate,
      deleteMaterial,
      rescheduleSession,
      correctGrade
    } satisfies AdminManageServiceApi
  })
)
