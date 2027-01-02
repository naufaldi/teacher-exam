import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import type { SqlError } from "@effect/sql/SqlError"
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
import { ADMIN_PAGE_SIZE, AdminAuditIdSchema, type AdminEditLock, type AdminListQuery } from "@teacher-exam/shared"
import { and, asc, desc, eq, inArray, like, or, type SQL, sql } from "drizzle-orm"
import type { SQLiteTable } from "drizzle-orm/sqlite-core"
import { Effect, Schema } from "effect"
import { examEditLocks, noActiveSession, noExamAttempts } from "../../lib/admin-edit-lock"
import { rowToQuestion } from "../../lib/question-mapper"
import { buildQuestionUpdate, hasQuestionChanges } from "../../lib/question-update"
import { TeacherExamApi } from "../definition"
import {
  type AdminContext,
  adminContext,
  audit,
  auditedWrite,
  changes,
  commitEdit,
  confirmMatches,
  deleteMaterial,
  deleteUser,
  detailed,
  findTarget,
  invalid,
  locked
} from "../lib/admin-kit"
import { runDb } from "../lib/db-effect"
import { CurrentSuperAdmin } from "../middleware/super-admin"
import { type AppDb, DbClient } from "../services/db"

const iso = (value: Date) => value.toISOString()
const isoOrNull = (value: Date | null | undefined) => value ? value.toISOString() : null
const stamps = (row: { createdAt: Date; updatedAt: Date }) => ({
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt)
})

function search(q: string | undefined, ...columns: Array<Parameters<typeof like>[0]>): SQL | undefined {
  const term = q?.trim()
  return term ? or(...columns.map((column) => like(column, `%${term}%`))) : undefined
}

const pageOf = <A>(rows: ReadonlyArray<A>, offset: number) => ({
  items: rows.slice(0, ADMIN_PAGE_SIZE),
  nextOffset: rows.length > ADMIN_PAGE_SIZE ? offset + ADMIN_PAGE_SIZE : null
})

/** Serves one page of a list. `fetch` must return up to `limit` rows from `offset`. */
const list = <R, A>(
  fetch: (db: AppDb, query: AdminListQuery, limit: number, offset: number) => Effect.Effect<ReadonlyArray<R>, SqlError>,
  toItem: (row: R) => A
) =>
({ urlParams }: { urlParams: AdminListQuery }) =>
  Effect.gen(function*() {
    const db = yield* DbClient
    const offset = urlParams.offset ?? 0
    const { items, nextOffset } = pageOf(yield* runDb(fetch(db, urlParams, ADMIN_PAGE_SIZE + 1, offset)), offset)
    return { items: items.map((row) => toItem(row)), nextOffset }
  })

const examRows = (db: AppDb, where: SQL | undefined, offset = 0) =>
  db.select({
    exam: exams,
    ownerEmail: user.email,
    questionCount: sql<number>`(select count(*) from ${questions} where ${questions.examId} = ${exams.id})`
  })
    .from(exams)
    .innerJoin(user, eq(exams.userId, user.id))
    .where(where)
    .orderBy(desc(exams.createdAt), desc(exams.id))
    .limit(ADMIN_PAGE_SIZE + 1)
    .offset(offset)

const toExam = ({ exam, ownerEmail, questionCount }: Effect.Effect.Success<ReturnType<typeof examRows>>[number]) => ({
  ...exam,
  ownerId: exam.userId,
  ownerEmail,
  inBank: exam.bankedAt !== null,
  questionCount: Number(questionCount),
  ...stamps(exam)
})

const findExam = (db: AppDb, id: string) =>
  Effect.map(findTarget(examRows(db, eq(exams.id, id)), "exam", id), (row) => toExam(row))
const findExamRow = (db: AppDb, id: string) =>
  findTarget(db.select().from(exams).where(eq(exams.id, id)).limit(1), "exam", id)
const findClass = (db: AppDb, id: string) =>
  findTarget(db.select().from(classes).where(eq(classes.id, id)).limit(1), "class", id)
const findSession = (db: AppDb, id: string) =>
  findTarget(db.select().from(examSessions).where(eq(examSessions.id, id)).limit(1), "session", id)
const findTemplate = (db: AppDb, id: string) =>
  findTarget(db.select().from(examTemplates).where(eq(examTemplates.id, id)).limit(1), "template", id)
const inClass = (classId: string, id: string) => and(eq(students.id, id), eq(students.classId, classId))
const findStudent = (db: AppDb, classId: string, id: string) =>
  findTarget(db.select().from(students).where(inClass(classId, id)).limit(1), "student", id)

const examLock = (id: string, kind: "examLock" | "questionLock") =>
  Effect.map(examEditLocks(id), (locks) => locks[kind])

const refuseLocked = <E, R>(lock: Effect.Effect<AdminEditLock, E, R>) =>
  Effect.flatMap(lock, (current) => current === "none" ? Effect.void : locked(current))

const studentLock = (db: AppDb, id: string) =>
  Effect.map(
    runDb(
      db.select({ id: sessionStudents.id }).from(sessionStudents).where(eq(sessionStudents.studentId, id)).limit(1)
    ),
    (rows): AdminEditLock => rows.length > 0 ? "attempts" : "none"
  )

const sessionLock = (session: { status: string; opensAt: Date }, nowMs: number): AdminEditLock =>
  session.status !== "scheduled" || session.opensAt.getTime() <= nowMs ? "active_session" : "none"

type Edit = Parameters<typeof commitEdit>[1]

/** Applies a roster change and bumps the class version in the same batch. */
const rosterEdit = (
  ctx: AdminContext,
  cls: typeof classes.$inferSelect,
  expected: string,
  entry: Edit["audit"],
  then: NonNullable<Edit["then"]>,
  extra: Pick<Edit, "guard" | "lock"> = {}
) =>
  commitEdit(ctx, {
    table: classes,
    row: cls,
    expected,
    update: (updatedAt, unchanged) => ctx.db.update(classes).set({ updatedAt }).where(unchanged),
    audit: entry,
    then,
    ...extra
  })

export const AdminLive = HttpApiBuilder.group(TeacherExamApi, "admin", (handlers) =>
  handlers
    .handle("adminOverview", () =>
      Effect.gen(function*() {
        const db = yield* DbClient
        const count = (table: SQLiteTable, where?: SQL) =>
          Effect.map(
            runDb(db.select({ n: sql<number>`count(*)` }).from(table).where(where)),
            (rows) => Number(rows[0]?.n ?? 0)
          )
        return yield* Effect.all({
          teachers: count(user, eq(user.role, "teacher")),
          exams: count(exams),
          publicSheets: count(exams, eq(exams.isPublic, true)),
          questions: count(questions),
          classes: count(classes),
          students: count(students),
          templates: count(examTemplates),
          sessions: count(examSessions),
          submissions: count(sessionStudents),
          materials: count(pdfUploads)
        })
      }))
    .handle(
      "adminListUsers",
      list(
        (db, { q }, limit, offset) =>
          db.select({
            row: user,
            examCount: sql<number>`(select count(*) from "exams" where "exams"."user_id" = "user"."id")`,
            classCount: sql<number>`(select count(*) from "classes" where "classes"."user_id" = "user"."id")`,
            providers: sql<
              string | null
            >`(select group_concat("account"."provider_id") from "account" where "account"."user_id" = "user"."id")`
          })
            .from(user)
            .where(search(q, user.email, user.name))
            .orderBy(desc(user.createdAt), desc(user.id))
            .limit(limit)
            .offset(offset),
        ({ classCount, examCount, providers, row }) => ({
          ...row,
          providers: providers === null ? [] : providers.split(","),
          examCount: Number(examCount),
          classCount: Number(classCount),
          lastLoginAt: isoOrNull(row.lastLoginAt),
          ...stamps(row)
        })
      )
    )
    .handle("adminDeleteUser", ({ path, payload }) =>
      Effect.flatMap(CurrentSuperAdmin, ({ userId }) =>
        deleteUser(userId, path.id, payload.confirm)))
    .handle(
      "adminListExams",
      list((db, { q }, _, offset) =>
        examRows(db, search(q, exams.title, user.email), offset), (row) => toExam(row))
    )
    .handle("adminGetExam", ({ path }) =>
      Effect.gen(function*() {
        const db = yield* DbClient
        const exam = yield* findExam(db, path.id)
        const rows = yield* runDb(
          db.select().from(questions).where(eq(questions.examId, path.id)).orderBy(asc(questions.number))
        )
        return { exam, questions: rows.map((q) => rowToQuestion(q)), ...(yield* examEditLocks(path.id)) }
      }))
    .handle("adminSetExamVisibility", ({ path, payload: { isPublic } }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const exam = yield* findExam(ctx.db, path.id)
        yield* auditedWrite(
          ctx,
          audit(isPublic ? "exam.publish" : "exam.unpublish", "exam", exam.id, exam.title),
          ctx.db.update(exams).set({ isPublic, updatedAt: new Date() }).where(eq(exams.id, path.id))
        )
        return yield* findExam(ctx.db, path.id)
      }))
    .handle("adminDeleteExam", ({ path, payload }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const exam = yield* findExam(ctx.db, path.id)
        yield* confirmMatches(payload.confirm, exam.title, "judul lembar")
        yield* auditedWrite(
          ctx,
          audit("exam.delete", "exam", exam.id, exam.title),
          ctx.db.delete(exams).where(eq(exams.id, path.id))
        )
      }))
    .handle("adminListClasses", ({ urlParams }) =>
      Effect.gen(function*() {
        const db = yield* DbClient
        const where = search(urlParams.q, classes.name, user.email)
        const offset = urlParams.offset ?? 0
        const order = [desc(classes.createdAt), desc(classes.id)]
        const { items, nextOffset } = pageOf(
          yield* runDb(
            db.select({ cls: classes, ownerEmail: user.email })
              .from(classes)
              .innerJoin(user, eq(classes.userId, user.id))
              .where(where)
              .orderBy(...order)
              .limit(ADMIN_PAGE_SIZE + 1)
              .offset(offset)
          ),
          offset
        )
        const classIds = db.select({ id: classes.id })
          .from(classes)
          .innerJoin(user, eq(classes.userId, user.id))
          .where(where)
          .orderBy(...order)
          .limit(ADMIN_PAGE_SIZE)
          .offset(offset)
        const roster = items.length === 0 ? [] : yield* runDb(
          db.select({
            id: students.id,
            name: students.name,
            identifier: students.identifier,
            classId: students.classId,
            hasSubmissions: sql<
              number
            >`exists (select 1 from "session_students" where "session_students"."student_id" = "students"."id")`
          }).from(students)
            .where(inArray(students.classId, classIds))
            .orderBy(asc(students.name))
        )
        return {
          items: items.map(({ cls, ownerEmail }) => {
            const members = roster.filter((s) => s.classId === cls.id).map(({ classId: _, ...s }) => ({
              ...s,
              hasSubmissions: Number(s.hasSubmissions) === 1
            }))
            return {
              id: cls.id,
              name: cls.name,
              ownerId: cls.userId,
              ownerEmail,
              grade: cls.grade,
              studentCount: members.length,
              students: members,
              ...stamps(cls)
            }
          }),
          nextOffset
        }
      }))
    .handle("adminDeleteClass", ({ path, payload }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const cls = yield* findClass(ctx.db, path.id)
        yield* confirmMatches(payload.confirm, cls.name, "nama kelas")
        yield* auditedWrite(
          ctx,
          audit("class.delete", "class", cls.id, cls.name),
          ctx.db.delete(classes).where(eq(classes.id, path.id))
        )
      }))
    .handle(
      "adminListSessions",
      list(
        (db, { q }, limit, offset) =>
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
            .where(search(q, examSessions.sessionCode, exams.title, user.email))
            .orderBy(desc(examSessions.createdAt), desc(examSessions.id))
            .limit(limit)
            .offset(offset),
        ({ participants, session, submitted, ...joined }) => ({
          ...session,
          ...joined,
          opensAt: iso(session.opensAt),
          closesAt: iso(session.closesAt),
          participantCount: Number(participants),
          submittedCount: Number(submitted),
          updatedAt: iso(session.updatedAt)
        })
      )
    )
    .handle("adminCloseSession", ({ path }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const session = yield* findSession(ctx.db, path.id)
        yield* auditedWrite(
          ctx,
          audit("session.close", "session", session.id, session.sessionCode),
          ctx.db.update(examSessions).set({ status: "closed", updatedAt: new Date() })
            .where(eq(examSessions.id, path.id))
        )
      }))
    .handle("adminListSubmissions", ({ path }) =>
      Effect.gen(function*() {
        const db = yield* DbClient
        yield* findSession(db, path.id)
        const rows = yield* runDb(
          db.select({ student: sessionStudents, result: sessionResults })
            .from(sessionStudents)
            .leftJoin(sessionResults, eq(sessionResults.sessionStudentId, sessionStudents.id))
            .where(eq(sessionStudents.sessionId, path.id))
            .orderBy(asc(sessionStudents.studentName))
        )
        return rows.map(({ result, student }) => ({
          id: student.id,
          resultId: result?.id ?? null,
          resultUpdatedAt: isoOrNull(result?.updatedAt),
          studentName: student.studentName,
          submittedAt: isoOrNull(student.submittedAt),
          score: result?.score ?? null,
          correctCount: result?.correctCount ?? null,
          totalCount: result?.totalCount ?? null,
          gradedStatus: result?.gradedStatus ?? null
        }))
      }))
    .handle(
      "adminListMaterials",
      list(
        (db, { q }, limit, offset) =>
          db.select({
            id: pdfUploads.id,
            fileName: pdfUploads.fileName,
            fileSize: pdfUploads.fileSize,
            status: pdfUploads.status,
            pageCount: pdfUploads.pageCount,
            uploadedAt: pdfUploads.uploadedAt,
            deletedAt: pdfUploads.deletedAt,
            ownerEmail: user.email
          })
            .from(pdfUploads)
            .innerJoin(user, eq(pdfUploads.userId, user.id))
            .where(search(q, pdfUploads.fileName, user.email))
            .orderBy(desc(pdfUploads.uploadedAt), desc(pdfUploads.id))
            .limit(limit)
            .offset(offset),
        ({ deletedAt, ...upload }) => ({ ...upload, uploadedAt: iso(upload.uploadedAt), deleted: deletedAt !== null })
      )
    )
    .handle(
      "adminListTemplates",
      list(
        (db, { q }, limit, offset) =>
          db.select({ template: examTemplates, ownerEmail: user.email })
            .from(examTemplates)
            .innerJoin(user, eq(examTemplates.userId, user.id))
            .where(search(q, examTemplates.name, user.email))
            .orderBy(desc(examTemplates.createdAt), desc(examTemplates.id))
            .limit(limit)
            .offset(offset),
        ({ ownerEmail, template }) => ({ ...template, ownerId: template.userId, ownerEmail, ...stamps(template) })
      )
    )
    .handle(
      "adminListAudit",
      list(
        (db, _, limit, offset) =>
          db.select({ entry: adminAuditLog, actorEmail: user.email })
            .from(adminAuditLog)
            .leftJoin(user, eq(adminAuditLog.actorUserId, user.id))
            .orderBy(desc(adminAuditLog.createdAt), desc(sql`${adminAuditLog}.rowid`))
            .limit(limit)
            .offset(offset),
        ({ actorEmail, entry }) => ({
          ...entry,
          id: Schema.decodeSync(AdminAuditIdSchema)(entry.id),
          actorEmail,
          detail: entry.detail ?? null,
          createdAt: iso(entry.createdAt)
        })
      )
    )
    .handle("adminUpdateUser", ({ path: { id }, payload: { expectedUpdatedAt, ...after } }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const { db } = ctx
        const isTeacher = and(eq(user.id, id), eq(user.role, "teacher"))
        const row = yield* findTarget(db.select().from(user).where(isTeacher).limit(1), "user", id)
        yield* commitEdit(ctx, {
          table: user,
          row,
          expected: expectedUpdatedAt,
          guard: eq(user.role, "teacher"),
          update: (updatedAt, unchanged) => db.update(user).set({ ...after, updatedAt }).where(unchanged),
          audit: detailed("user.update", ["user", id, row.email], changes(row, after))
        })
      }))
    .handle("adminUpdateExam", ({ path: { id }, payload: { expectedUpdatedAt, ...after } }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const row = yield* findExamRow(ctx.db, id)
        const lock = examLock(id, "examLock")
        yield* refuseLocked(lock)
        yield* commitEdit(ctx, {
          table: exams,
          row,
          expected: expectedUpdatedAt,
          guard: noActiveSession(),
          update: (updatedAt, unchanged) => ctx.db.update(exams).set({ ...after, updatedAt }).where(unchanged),
          audit: detailed("exam.update", ["exam", id, after.title], changes(row, after)),
          lock
        })
      }))
    .handle("adminUpdateQuestion", ({ path: { id }, payload }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const { db } = ctx
        if (!hasQuestionChanges(payload.changes)) return yield* invalid("Tidak ada perubahan soal")
        const question = yield* findTarget(
          db.select().from(questions).where(eq(questions.id, id)).limit(1),
          "question",
          id
        )
        const exam = yield* findExamRow(db, question.examId)
        const lock = examLock(exam.id, "questionLock")
        yield* refuseLocked(lock)
        const { correctAnswer, optionA, optionB, optionC, optionD, status, text, type } = question
        yield* commitEdit(ctx, {
          table: exams,
          row: exam,
          expected: payload.expectedUpdatedAt,
          guard: and(noActiveSession(), noExamAttempts()),
          update: (updatedAt, unchanged) => db.update(exams).set({ updatedAt }).where(unchanged),
          audit: detailed("question.update", ["question", id, `${exam.title} · soal ${question.number}`], {
            examId: exam.id,
            before: {
              text,
              type,
              optionA,
              optionB,
              optionC,
              optionD,
              correctAnswer,
              payload: question.payload,
              status
            },
            changes: payload.changes
          }),
          then: (audited) =>
            db.update(questions).set(buildQuestionUpdate(question, payload.changes))
              .where(and(eq(questions.id, id), audited)),
          lock
        })
      }))
    .handle("adminUpdateClass", ({ path: { id }, payload: { expectedUpdatedAt, ...after } }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const row = yield* findClass(ctx.db, id)
        yield* commitEdit(ctx, {
          table: classes,
          row,
          expected: expectedUpdatedAt,
          update: (updatedAt, unchanged) => ctx.db.update(classes).set({ ...after, updatedAt }).where(unchanged),
          audit: detailed("class.update", ["class", id, after.name], changes(row, after))
        })
      }))
    .handle("adminAddStudent", ({ path: { id: classId }, payload: { expectedUpdatedAt, ...after } }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const { db } = ctx
        const cls = yield* findClass(db, classId)
        const id = crypto.randomUUID()
        const entry = detailed("student.add", ["student", id, `${after.name} · ${cls.name}`], { classId, after })
        yield* rosterEdit(ctx, cls, expectedUpdatedAt, entry, (audited) =>
          db.insert(students).select(
            db.select({
              id: sql<string>`${id}`.as("id"),
              classId: classes.id,
              name: sql<string>`${after.name}`.as("name"),
              identifier: sql<string | null>`${after.identifier}`.as("identifier"),
              createdAt: sql<number>`${Date.now()}`.as("created_at")
            }).from(classes).where(and(eq(classes.id, classId), audited))
          ))
      }))
    .handle(
      "adminUpdateStudent",
      ({ path: { id: classId, studentId }, payload: { expectedUpdatedAt, ...after } }) =>
        Effect.gen(function*() {
          const ctx = yield* adminContext
          const cls = yield* findClass(ctx.db, classId)
          const student = yield* findStudent(ctx.db, classId, studentId)
          const entry = detailed("student.update", ["student", studentId, `${after.name} · ${cls.name}`], {
            classId,
            ...changes(student, after)
          })
          yield* rosterEdit(ctx, cls, expectedUpdatedAt, entry, (audited) =>
            ctx.db.update(students).set(after).where(and(inClass(classId, studentId), audited)))
        })
    )
    .handle("adminRemoveStudent", ({ path: { id: classId, studentId }, payload }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const cls = yield* findClass(ctx.db, classId)
        const student = yield* findStudent(ctx.db, classId, studentId)
        const lock = studentLock(ctx.db, studentId)
        yield* refuseLocked(lock)
        yield* confirmMatches(payload.confirm, student.name, "nama siswa")
        const guard =
          sql`not exists (select 1 from "session_students" where "session_students"."student_id" = ${studentId})`
        const entry = detailed("student.remove", ["student", studentId, `${student.name} · ${cls.name}`], {
          classId,
          before: { name: student.name, identifier: student.identifier }
        })
        yield* rosterEdit(
          ctx,
          cls,
          payload.expectedUpdatedAt,
          entry,
          (audited) =>
            ctx.db.delete(students).where(and(inClass(classId, studentId), audited, guard)),
          { guard, lock }
        )
      }))
    .handle("adminUpdateTemplate", ({ path: { id }, payload: { expectedUpdatedAt, ...after } }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const row = yield* findTemplate(ctx.db, id)
        yield* commitEdit(ctx, {
          table: examTemplates,
          row,
          expected: expectedUpdatedAt,
          update: (updatedAt, unchanged) =>
            ctx.db.update(examTemplates).set({ ...after, updatedAt }).where(unchanged),
          audit: detailed("template.update", ["template", id, after.name], changes(row, after))
        })
      }))
    .handle("adminDeleteTemplate", ({ path: { id }, payload }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const row = yield* findTemplate(ctx.db, id)
        yield* confirmMatches(payload.confirm, row.name, "nama template")
        yield* commitEdit(ctx, {
          table: examTemplates,
          row,
          expected: payload.expectedUpdatedAt,
          update: (_, unchanged) =>
            ctx.db.update(examTemplates).set({ updatedAt: row.updatedAt }).where(unchanged),
          audit: detailed("template.delete", ["template", id, row.name], {
            before: { name: row.name, ownerId: row.userId, usageCount: row.usageCount }
          }),
          then: (audited) =>
            ctx.db.delete(examTemplates).where(and(eq(examTemplates.id, id), audited))
        })
      }))
    .handle("adminDeleteMaterial", ({ path, payload }) =>
      Effect.flatMap(CurrentSuperAdmin, ({ userId }) =>
        deleteMaterial(userId, path.id, payload.confirm)))
    .handle("adminRescheduleSession", ({ path: { id }, payload }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const { db } = ctx
        const row = yield* findSession(db, id)
        const nowMs = Date.now()
        yield* refuseLocked(Effect.succeed(sessionLock(row, nowMs)))
        const [open, close] = [Date.parse(payload.opensAt), Date.parse(payload.closesAt)]
        if (Number.isNaN(open) || Number.isNaN(close)) {
          return yield* invalid("Tanggal sesi tidak valid")
        }
        if (open <= nowMs) {
          return yield* invalid("Waktu buka harus di masa depan")
        }
        if (close <= open) {
          return yield* invalid("Waktu tutup harus setelah waktu buka")
        }
        const window = { opensAt: new Date(open), closesAt: new Date(close) }
        const shown = (w: typeof window) => ({ opensAt: iso(w.opensAt), closesAt: iso(w.closesAt) })
        yield* commitEdit(ctx, {
          table: examSessions,
          row,
          expected: payload.expectedUpdatedAt,
          guard: and(eq(examSessions.status, "scheduled"), sql`${examSessions.opensAt} > ${nowMs}`),
          update: (updatedAt, unchanged) =>
            db.update(examSessions).set({ ...window, updatedAt }).where(unchanged),
          audit: detailed("session.reschedule", ["session", id, row.sessionCode], {
            before: shown(row),
            after: shown(window)
          }),
          lock: Effect.map(
            runDb(db.select().from(examSessions).where(eq(examSessions.id, id))),
            ([current]): AdminEditLock =>
              current ? sessionLock(current, Date.now()) : "none"
          )
        })
      }))
    .handle("adminCorrectGrade", ({ path: { id }, payload: { expectedUpdatedAt, reason, score } }) =>
      Effect.gen(function*() {
        const ctx = yield* adminContext
        const row = yield* findTarget(
          ctx.db.select().from(sessionResults).where(eq(sessionResults.id, id)).limit(1),
          "result",
          id
        )
        yield* commitEdit(ctx, {
          table: sessionResults,
          row,
          expected: expectedUpdatedAt,
          update: (now, unchanged) =>
            ctx.db.update(sessionResults).set({ score, gradedStatus: "manual", gradedAt: now, updatedAt: now })
              .where(unchanged),
          audit: detailed("result.correct", ["result", id, row.studentName], {
            sessionId: row.sessionId,
            examId: row.examId,
            before: { score: row.score, gradedStatus: row.gradedStatus, gradedAt: isoOrNull(row.gradedAt) },
            after: { score, gradedStatus: "manual" },
            reason
          })
        })
      })))
