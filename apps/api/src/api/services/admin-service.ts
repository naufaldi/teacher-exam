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
  AdminAuditEntry,
  AdminClass,
  AdminExam,
  AdminExamDetail,
  AdminListQuery,
  AdminMaterial,
  AdminOverview,
  AdminSession,
  AdminSubmission,
  AdminUser
} from "@teacher-exam/shared"
import { AdminAuditIdSchema } from "@teacher-exam/shared"
import { and, asc, desc, eq, inArray, like, or, type SQL, sql } from "drizzle-orm"
import type { SQLiteTable } from "drizzle-orm/sqlite-core"
import { Context, Data, Effect, Layer, Schema } from "effect"
import type { ApiDatabaseError } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { writeBatch } from "../lib/write-batch"
import { DbClient } from "./db"

export class AdminAccessDenied extends Data.TaggedError("AdminAccessDenied")<{ userId: string }> {}

export class AdminTargetNotFound extends Data.TaggedError("AdminTargetNotFound")<{
  targetType: string
  id: string
}> {}

export class AdminConfirmationMismatch extends Data.TaggedError("AdminConfirmationMismatch")<{
  expected: string
}> {}

export class AdminSelfProtection extends Data.TaggedError("AdminSelfProtection")<{ reason: string }> {}

type Db<A, E = never> = Effect.Effect<A, E | ApiDatabaseError>

export interface AdminServiceApi {
  readonly requireSuperAdmin: (userId: string) => Db<{ readonly userId: string }, AdminAccessDenied>
  readonly overview: () => Db<AdminOverview>
  readonly listUsers: (query: AdminListQuery) => Db<ReadonlyArray<AdminUser>>
  readonly deleteUser: (
    actorId: string,
    targetId: string,
    confirm: string
  ) => Db<void, AdminTargetNotFound | AdminConfirmationMismatch | AdminSelfProtection>
  readonly listExams: (query: AdminListQuery) => Db<ReadonlyArray<AdminExam>>
  readonly getExam: (id: string) => Db<AdminExamDetail, AdminTargetNotFound>
  readonly setExamVisibility: (actorId: string, id: string, isPublic: boolean) => Db<AdminExam, AdminTargetNotFound>
  readonly deleteExam: (
    actorId: string,
    id: string,
    confirm: string
  ) => Db<void, AdminTargetNotFound | AdminConfirmationMismatch>
  readonly listClasses: (query: AdminListQuery) => Db<ReadonlyArray<AdminClass>>
  readonly deleteClass: (
    actorId: string,
    id: string,
    confirm: string
  ) => Db<void, AdminTargetNotFound | AdminConfirmationMismatch>
  readonly listSessions: (query: AdminListQuery) => Db<ReadonlyArray<AdminSession>>
  readonly closeSession: (actorId: string, id: string) => Db<void, AdminTargetNotFound>
  readonly listSubmissions: (sessionId: string) => Db<ReadonlyArray<AdminSubmission>, AdminTargetNotFound>
  readonly listMaterials: (query: AdminListQuery) => Db<ReadonlyArray<AdminMaterial>>
  readonly listAudit: () => Db<ReadonlyArray<AdminAuditEntry>>
}

export class AdminService extends Context.Tag("AdminService")<AdminService, AdminServiceApi>() {}

const LIST_LIMIT = 200

function iso(value: Date | null | undefined): string {
  return value instanceof Date ? value.toISOString() : new Date(0).toISOString()
}

function isoOrNull(value: Date | null | undefined): string | null {
  return value instanceof Date ? value.toISOString() : null
}

function search(q: string | undefined, ...columns: Array<Parameters<typeof like>[0]>): SQL | undefined {
  const term = q?.trim()
  if (term === undefined || term.length === 0) return undefined
  return or(...columns.map((column) => like(column, `%${term}%`)))
}

function auditRow(actorId: string, action: string, targetType: string, targetId: string, targetLabel: string) {
  return { actorUserId: actorId, action, targetType, targetId, targetLabel }
}

export const AdminServiceLive = Layer.effect(
  AdminService,
  Effect.gen(function*() {
    const db = yield* DbClient
    const sqlClient = yield* SqlClient
    const provide = <A, E>(effect: Effect.Effect<A, E, DbClient | SqlClient>) =>
      effect.pipe(Effect.provideService(DbClient, db), Effect.provideService(SqlClient, sqlClient))

    const count = (table: SQLiteTable, where?: SQL) =>
      Effect.map(
        runDb(db.select({ n: sql<number>`count(*)` }).from(table).where(where)),
        (rows) => Number(rows[0]?.n ?? 0)
      )

    const requireSuperAdmin: AdminServiceApi["requireSuperAdmin"] = (userId) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(
          db.select({ id: user.id }).from(user)
            .where(and(
              eq(user.id, userId),
              eq(user.role, "super_admin"),
              sql`exists (select 1 from "account" where "account"."user_id" = "user"."id" and "account"."provider_id" = 'credential')`,
              sql`not exists (select 1 from "account" where "account"."user_id" = "user"."id" and "account"."provider_id" <> 'credential')`
            ))
            .limit(1)
        )
        if (rows.length === 0) return yield* Effect.fail(new AdminAccessDenied({ userId }))
        return { userId }
      }))

    const overview: AdminServiceApi["overview"] = () =>
      provide(Effect.gen(function*() {
        const [
          teachers,
          examCount,
          publicSheets,
          questionCount,
          classCount,
          studentCount,
          templates,
          sessions,
          submissions,
          materials
        ] = yield* Effect.all([
          count(user, eq(user.role, "teacher")),
          count(exams),
          count(exams, eq(exams.isPublic, true)),
          count(questions),
          count(classes),
          count(students),
          count(examTemplates),
          count(examSessions),
          count(sessionStudents),
          count(pdfUploads)
        ])
        return {
          teachers,
          exams: examCount,
          publicSheets,
          questions: questionCount,
          classes: classCount,
          students: studentCount,
          templates,
          sessions,
          submissions,
          materials
        }
      }))

    const listUsers: AdminServiceApi["listUsers"] = (query) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(
          db.select({
            row: user,
            examCount: sql<number>`(select count(*) from "exams" where "exams"."user_id" = "user"."id")`,
            classCount: sql<number>`(select count(*) from "classes" where "classes"."user_id" = "user"."id")`,
            providers: sql<
              string | null
            >`(select group_concat("account"."provider_id") from "account" where "account"."user_id" = "user"."id")`
          })
            .from(user)
            .where(search(query.q, user.email, user.name))
            .orderBy(desc(user.createdAt))
            .limit(LIST_LIMIT)
        )
        return rows.map(({ classCount, examCount, providers, row }) => ({
          id: row.id,
          name: row.name,
          email: row.email,
          role: row.role,
          school: row.school,
          emailVerified: row.emailVerified,
          providers: providers === null ? [] : providers.split(","),
          examCount: Number(examCount),
          classCount: Number(classCount),
          lastLoginAt: isoOrNull(row.lastLoginAt),
          createdAt: iso(row.createdAt)
        }))
      }))

    const deleteUser: AdminServiceApi["deleteUser"] = (actorId, targetId, confirm) =>
      provide(Effect.gen(function*() {
        if (actorId === targetId) {
          return yield* Effect.fail(
            new AdminSelfProtection({ reason: "Super admin tidak bisa menghapus akunnya sendiri" })
          )
        }
        const rows = yield* runDb(db.select().from(user).where(eq(user.id, targetId)).limit(1))
        const target = rows[0]
        if (!target) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "user", id: targetId }))
        if (target.role === "super_admin") {
          return yield* Effect.fail(
            new AdminSelfProtection({ reason: "Akun super admin tidak bisa dihapus dari sini" })
          )
        }
        if (confirm.trim().toLowerCase() !== target.email.toLowerCase()) {
          return yield* Effect.fail(new AdminConfirmationMismatch({ expected: "email guru" }))
        }
        yield* writeBatch([
          db.insert(adminAuditLog).values(auditRow(actorId, "user.delete", "user", target.id, target.email)),
          db.delete(user).where(and(eq(user.id, target.id), eq(user.role, "teacher")))
        ])
      }))

    const examRows = (where: SQL | undefined) =>
      runDb(
        db.select({
          exam: exams,
          ownerEmail: user.email,
          questionCount: sql<number>`(select count(*) from ${questions} where ${questions.examId} = ${exams.id})`
        })
          .from(exams)
          .innerJoin(user, eq(exams.userId, user.id))
          .where(where)
          .orderBy(desc(exams.createdAt))
          .limit(LIST_LIMIT)
      ).pipe(Effect.map((rows) =>
        rows.map(({ exam, ownerEmail, questionCount }) => ({
          id: exam.id,
          title: exam.title,
          ownerId: exam.userId,
          ownerEmail,
          subject: exam.subject,
          grade: exam.grade,
          status: exam.status,
          isPublic: exam.isPublic,
          inBank: exam.bankedAt !== null,
          questionCount: Number(questionCount),
          createdAt: iso(exam.createdAt)
        }))
      ))

    const findExam = (id: string) =>
      Effect.gen(function*() {
        const rows = yield* examRows(eq(exams.id, id))
        const found = rows[0]
        if (!found) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "exam", id }))
        return found
      })

    const listExams: AdminServiceApi["listExams"] = (query) =>
      provide(examRows(search(query.q, exams.title, user.email)))

    const getExam: AdminServiceApi["getExam"] = (id) =>
      provide(Effect.gen(function*() {
        const exam = yield* findExam(id)
        const rows = yield* runDb(
          db.select().from(questions).where(eq(questions.examId, id)).orderBy(asc(questions.number))
        )
        return {
          exam,
          questions: rows.map((q) => ({ id: q.id, number: q.number, type: q.type, text: q.text, status: q.status }))
        }
      }))

    const setExamVisibility: AdminServiceApi["setExamVisibility"] = (actorId, id, isPublic) =>
      provide(Effect.gen(function*() {
        const exam = yield* findExam(id)
        yield* writeBatch([
          db.insert(adminAuditLog).values(
            auditRow(actorId, isPublic ? "exam.publish" : "exam.unpublish", "exam", exam.id, exam.title)
          ),
          db.update(exams).set({ isPublic, updatedAt: new Date() }).where(eq(exams.id, id))
        ])
        return yield* findExam(id)
      }))

    const deleteExam: AdminServiceApi["deleteExam"] = (actorId, id, confirm) =>
      provide(Effect.gen(function*() {
        const exam = yield* findExam(id)
        if (confirm.trim() !== exam.title.trim()) {
          return yield* Effect.fail(new AdminConfirmationMismatch({ expected: "judul lembar" }))
        }
        yield* writeBatch([
          db.insert(adminAuditLog).values(auditRow(actorId, "exam.delete", "exam", exam.id, exam.title)),
          db.delete(exams).where(eq(exams.id, id))
        ])
      }))

    const listClasses: AdminServiceApi["listClasses"] = (query) =>
      provide(Effect.gen(function*() {
        const where = search(query.q, classes.name, user.email)
        const rows = yield* runDb(
          db.select({ cls: classes, ownerEmail: user.email })
            .from(classes)
            .innerJoin(user, eq(classes.userId, user.id))
            .where(where)
            .orderBy(desc(classes.createdAt))
            .limit(LIST_LIMIT)
        )
        const classIds = db.select({ id: classes.id })
          .from(classes)
          .innerJoin(user, eq(classes.userId, user.id))
          .where(where)
          .orderBy(desc(classes.createdAt))
          .limit(LIST_LIMIT)
        const roster = rows.length === 0 ? [] : yield* runDb(
          db.select({ id: students.id, name: students.name, classId: students.classId }).from(students)
            .where(inArray(students.classId, classIds))
            .orderBy(asc(students.name))
        )
        return rows.map(({ cls, ownerEmail }) => {
          const members = roster.filter((s) => s.classId === cls.id).map((s) => ({ id: s.id, name: s.name }))
          return {
            id: cls.id,
            name: cls.name,
            ownerId: cls.userId,
            ownerEmail,
            grade: cls.grade,
            studentCount: members.length,
            students: members,
            createdAt: iso(cls.createdAt)
          }
        })
      }))

    const deleteClass: AdminServiceApi["deleteClass"] = (actorId, id, confirm) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(db.select().from(classes).where(eq(classes.id, id)).limit(1))
        const cls = rows[0]
        if (!cls) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "class", id }))
        if (confirm.trim() !== cls.name.trim()) {
          return yield* Effect.fail(new AdminConfirmationMismatch({ expected: "nama kelas" }))
        }
        yield* writeBatch([
          db.insert(adminAuditLog).values(auditRow(actorId, "class.delete", "class", cls.id, cls.name)),
          db.delete(classes).where(eq(classes.id, id))
        ])
      }))

    const listSessions: AdminServiceApi["listSessions"] = (query) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(
          db.select({
            session: examSessions,
            examTitle: exams.title,
            ownerEmail: user.email,
            className: classes.name,
            participants: sql<
              number
            >`(select count(*) from ${sessionStudents} where ${sessionStudents.sessionId} = ${examSessions.id})`,
            submitted: sql<
              number
            >`(select count(*) from ${sessionStudents} where ${sessionStudents.sessionId} = ${examSessions.id} and ${sessionStudents.submittedAt} is not null)`
          })
            .from(examSessions)
            .innerJoin(exams, eq(examSessions.examId, exams.id))
            .innerJoin(user, eq(exams.userId, user.id))
            .innerJoin(classes, eq(examSessions.classId, classes.id))
            .where(search(query.q, examSessions.sessionCode, exams.title, user.email))
            .orderBy(desc(examSessions.createdAt))
            .limit(LIST_LIMIT)
        )
        return rows.map(({ className, examTitle, ownerEmail, participants, session, submitted }) => ({
          id: session.id,
          sessionCode: session.sessionCode,
          examId: session.examId,
          examTitle,
          ownerEmail,
          className,
          status: session.status,
          opensAt: iso(session.opensAt),
          closesAt: iso(session.closesAt),
          participantCount: Number(participants),
          submittedCount: Number(submitted)
        }))
      }))

    const findSession = (id: string) =>
      Effect.gen(function*() {
        const rows = yield* runDb(db.select().from(examSessions).where(eq(examSessions.id, id)).limit(1))
        const found = rows[0]
        if (!found) return yield* Effect.fail(new AdminTargetNotFound({ targetType: "session", id }))
        return found
      })

    const closeSession: AdminServiceApi["closeSession"] = (actorId, id) =>
      provide(Effect.gen(function*() {
        const session = yield* findSession(id)
        yield* writeBatch([
          db.insert(adminAuditLog).values(
            auditRow(actorId, "session.close", "session", session.id, session.sessionCode)
          ),
          db.update(examSessions).set({ status: "closed", updatedAt: new Date() }).where(eq(examSessions.id, id))
        ])
      }))

    const listSubmissions: AdminServiceApi["listSubmissions"] = (sessionId) =>
      provide(Effect.gen(function*() {
        yield* findSession(sessionId)
        const rows = yield* runDb(
          db.select({ student: sessionStudents, result: sessionResults })
            .from(sessionStudents)
            .leftJoin(sessionResults, eq(sessionResults.sessionStudentId, sessionStudents.id))
            .where(eq(sessionStudents.sessionId, sessionId))
            .orderBy(asc(sessionStudents.studentName))
        )
        return rows.map(({ result, student }) => ({
          id: student.id,
          studentName: student.studentName,
          submittedAt: isoOrNull(student.submittedAt),
          score: result?.score ?? null,
          correctCount: result?.correctCount ?? null,
          totalCount: result?.totalCount ?? null,
          gradedStatus: result?.gradedStatus ?? null
        }))
      }))

    const listMaterials: AdminServiceApi["listMaterials"] = (query) =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(
          db.select({ upload: pdfUploads, ownerEmail: user.email })
            .from(pdfUploads)
            .innerJoin(user, eq(pdfUploads.userId, user.id))
            .where(search(query.q, pdfUploads.fileName, user.email))
            .orderBy(desc(pdfUploads.uploadedAt))
            .limit(LIST_LIMIT)
        )
        return rows.map(({ ownerEmail, upload }) => ({
          id: upload.id,
          fileName: upload.fileName,
          ownerEmail,
          fileSize: upload.fileSize,
          status: upload.status,
          pageCount: upload.pageCount,
          uploadedAt: iso(upload.uploadedAt),
          deleted: upload.deletedAt !== null
        }))
      }))

    const listAudit: AdminServiceApi["listAudit"] = () =>
      provide(Effect.gen(function*() {
        const rows = yield* runDb(
          db.select({ entry: adminAuditLog, actorEmail: user.email })
            .from(adminAuditLog)
            .leftJoin(user, eq(adminAuditLog.actorUserId, user.id))
            .orderBy(desc(adminAuditLog.createdAt), desc(sql`${adminAuditLog}.rowid`))
            .limit(LIST_LIMIT)
        )
        return rows.map(({ actorEmail, entry }) => ({
          id: Schema.decodeSync(AdminAuditIdSchema)(entry.id),
          actorEmail,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          targetLabel: entry.targetLabel,
          createdAt: iso(entry.createdAt)
        }))
      }))

    return {
      requireSuperAdmin,
      overview,
      listUsers,
      deleteUser,
      listExams,
      getExam,
      setExamVisibility,
      deleteExam,
      listClasses,
      deleteClass,
      listSessions,
      closeSession,
      listSubmissions,
      listMaterials,
      listAudit
    } satisfies AdminServiceApi
  })
)
