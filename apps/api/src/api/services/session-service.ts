import { classes, exams, examSessions, questions, sessionResults, sessionStudents } from "@teacher-exam/db"
import { ExamIdSchema, resolveExamSubjectLabel, UserIdSchema } from "@teacher-exam/shared"
import type {
  CreateSessionInput,
  ExamSession,
  SaveSessionAnswersInput,
  SessionAttempt,
  SessionDetailResponse,
  SessionMonitorResponse,
  SessionMonitorStudent,
  SessionQuestion,
  SessionStatus,
  SessionStudent,
  StartSessionInput,
  SubmitSessionInput,
  TeacherSessionSummary
} from "@teacher-exam/shared"
import { and, count, countDistinct, eq, inArray, isNull, sql } from "drizzle-orm"
import { Context, Data, Effect, Layer, Match, Schema } from "effect"
import { ExamNotFoundError } from "../../errors"
import { rowToQuestion } from "../../lib/question-mapper"
import type { ApiDatabaseError } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { DbClient } from "./db"

export class SessionNotFoundError extends Data.TaggedError("SessionNotFoundError")<{
  code: string
}> {}

export class SessionStudentNotFoundError extends Data.TaggedError("SessionStudentNotFoundError")<{
  token: string
}> {}

export class ExamNotFinalError extends Data.TaggedError("ExamNotFinalError")<{
  examId: string
}> {}

export class SessionAlreadySubmittedError extends Data.TaggedError("SessionAlreadySubmittedError")<{
  token: string
}> {}

export class SessionNotOpenError extends Data.TaggedError("SessionNotOpenError")<{
  code: string
}> {}

export class SessionClosedError extends Data.TaggedError("SessionClosedError")<{
  code: string
}> {}

export class SessionWindowInvalidError extends Data.TaggedError("SessionWindowInvalidError")<{
  reason: string
}> {}

export class ClassNotFoundError extends Data.TaggedError("ClassNotFoundError")<{
  classId: string
}> {}

export class TeacherSessionNotFoundError extends Data.TaggedError("TeacherSessionNotFoundError")<{
  sessionId: string
}> {}

export class SessionSaveError extends Data.TaggedError("SessionSaveError")<{
  cause: unknown
}> {}

export interface SessionServiceApi {
  readonly createSession: (
    userId: string,
    examId: string,
    input: CreateSessionInput
  ) => Effect.Effect<
    ExamSession,
    | ExamNotFoundError
    | ExamNotFinalError
    | ClassNotFoundError
    | SessionWindowInvalidError
    | SessionSaveError
    | ApiDatabaseError
  >
  readonly listExamSessions: (
    userId: string,
    examId: string
  ) => Effect.Effect<ReadonlyArray<TeacherSessionSummary>, ExamNotFoundError | ApiDatabaseError>
  readonly getSessionMonitor: (
    userId: string,
    sessionId: string
  ) => Effect.Effect<SessionMonitorResponse, TeacherSessionNotFoundError | ApiDatabaseError>
  readonly closeSession: (
    userId: string,
    sessionId: string
  ) => Effect.Effect<TeacherSessionSummary, TeacherSessionNotFoundError | ApiDatabaseError>
  readonly getPublicSession: (
    code: string
  ) => Effect.Effect<SessionDetailResponse | null, ApiDatabaseError>
  readonly startSession: (
    code: string,
    input: StartSessionInput
  ) => Effect.Effect<
    SessionAttempt,
    | SessionNotFoundError
    | SessionStudentNotFoundError
    | SessionNotOpenError
    | SessionClosedError
    | SessionSaveError
    | ApiDatabaseError
  >
  readonly saveAnswers: (
    code: string,
    input: SaveSessionAnswersInput
  ) => Effect.Effect<
    { savedAt: string },
    | SessionNotFoundError
    | SessionStudentNotFoundError
    | SessionAlreadySubmittedError
    | SessionClosedError
    | ApiDatabaseError
  >
  readonly submitSession: (
    code: string,
    input: SubmitSessionInput
  ) => Effect.Effect<
    void,
    | SessionNotFoundError
    | SessionStudentNotFoundError
    | SessionAlreadySubmittedError
    | SessionClosedError
    | ApiDatabaseError
  >
}

export class SessionService extends Context.Tag("SessionService")<
  SessionService,
  SessionServiceApi
>() {}

type SessionRow = typeof examSessions.$inferSelect
type SessionWindow = Pick<SessionRow, "closesAt" | "durationMinutes" | "status">
type SessionStudentRow = typeof sessionStudents.$inferSelect

const SESSION_CODE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const SESSION_CODE_ATTEMPTS = 5

function randomIndex(max: number): number {
  const bytes = new Uint32Array(1)
  crypto.getRandomValues(bytes)
  return bytes[0]! % max
}

export function makeSessionCode(): string {
  let code = ""
  for (let i = 0; i < 6; i++) {
    code += SESSION_CODE_ALPHABET[randomIndex(SESSION_CODE_ALPHABET.length)]
  }
  return code
}

function makeToken(): string {
  return `tok_${crypto.randomUUID()}`
}

function toExamSession(row: SessionRow): ExamSession {
  return {
    id: row.id as ExamSession["id"],
    examId: row.examId as ExamSession["examId"],
    classId: row.classId as ExamSession["classId"],
    sessionCode: row.sessionCode,
    opensAt: row.opensAt instanceof Date ? row.opensAt.toISOString() : String(row.opensAt),
    closesAt: row.closesAt instanceof Date ? row.closesAt.toISOString() : String(row.closesAt),
    durationMinutes: row.durationMinutes,
    status: row.status,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt)
  }
}

export const SUBMIT_GRACE_MS = 60_000

function toDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value)
}

export function attemptDeadline(session: SessionWindow, joinedAt: Date): Date {
  const closesAt = toDate(session.closesAt)
  const minutes = session.durationMinutes
  if (minutes === null || minutes <= 0) return closesAt
  const personal = toDate(joinedAt).getTime() + minutes * 60_000
  return new Date(Math.min(closesAt.getTime(), personal))
}

function isSessionClosed(session: SessionRow, now: Date): boolean {
  return session.status === "closed" || now.getTime() >= toDate(session.closesAt).getTime()
}

export function effectiveSessionStatus(session: SessionRow, now: Date): SessionStatus {
  if (isSessionClosed(session, now)) return "closed"
  if (now.getTime() >= toDate(session.opensAt).getTime()) return "open"
  return "scheduled"
}

function toSessionSummary(
  row: SessionRow,
  now: Date,
  className: string | null,
  counts: Pick<TeacherSessionSummary, "joinedCount" | "submittedCount" | "gradedCount">
): TeacherSessionSummary {
  return {
    ...toExamSession(row),
    effectiveStatus: effectiveSessionStatus(row, now),
    className,
    ...counts
  }
}

function studentState(
  session: SessionRow,
  student: Pick<SessionStudentRow, "joinedAt" | "submittedAt">,
  now: Date
): SessionMonitorStudent["state"] {
  if (student.submittedAt !== null) return "submitted"
  return acceptsWrites(session, student, now) ? "in_progress" : "expired"
}

function countAnswers(answers: unknown): number {
  if (answers === null || typeof answers !== "object" || Array.isArray(answers)) return 0
  return Object.keys(answers).length
}

function toTime(value: Date | string | number): number {
  return toDate(value).getTime()
}

function acceptsWrites(session: SessionWindow, student: Pick<SessionStudentRow, "joinedAt">, now: Date): boolean {
  if (session.status === "closed") return false
  const deadline = attemptDeadline(session, toDate(student.joinedAt))
  return now.getTime() <= deadline.getTime() + SUBMIT_GRACE_MS
}

function toSessionAttempt(row: SessionStudentRow, session: SessionRow, now: Date): SessionAttempt {
  return {
    ...toSessionStudent(row),
    deadlineAt: attemptDeadline(session, toDate(row.joinedAt)).toISOString(),
    serverNow: now.toISOString(),
    answers: (row.answers ?? {}) as SessionAttempt["answers"]
  }
}

function toSessionStudent(row: SessionStudentRow): SessionStudent {
  return {
    id: row.id as SessionStudent["id"],
    sessionId: row.sessionId as SessionStudent["sessionId"],
    studentId: row.studentId as SessionStudent["studentId"],
    studentName: row.studentName,
    identifier: row.identifier,
    token: row.token,
    joinedAt: row.joinedAt instanceof Date ? row.joinedAt.toISOString() : String(row.joinedAt),
    submittedAt: row.submittedAt === null
      ? null
      : row.submittedAt instanceof Date
      ? row.submittedAt.toISOString()
      : String(row.submittedAt)
  }
}

function questionToSessionQuestion(q: ReturnType<typeof rowToQuestion>): SessionQuestion {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (x) => ({
      id: x.id,
      number: x.number,
      _tag: "mcq_single" as const,
      text: x.text,
      options: x.options
    })),
    Match.tag("mcq_multi", (x) => ({
      id: x.id,
      number: x.number,
      _tag: "mcq_multi" as const,
      text: x.text,
      options: x.options
    })),
    Match.tag("true_false", (x) => ({
      id: x.id,
      number: x.number,
      _tag: "true_false" as const,
      text: x.text,
      statements: x.statements.map((s) => ({ text: s.text }))
    })),
    Match.exhaustive
  )
}

export const SessionServiceLive = Layer.effect(
  SessionService,
  Effect.gen(function*() {
    const db = yield* DbClient

    const fetchSessionByCode = (
      code: string
    ): Effect.Effect<SessionRow, SessionNotFoundError | ApiDatabaseError, DbClient> =>
      Effect.gen(function*() {
        const rows = yield* runDb(
          db.select().from(examSessions).where(eq(examSessions.sessionCode, code)).limit(1)
        )
        const row = rows[0]
        if (!row) {
          return yield* Effect.fail(new SessionNotFoundError({ code }))
        }
        return row
      })

    const fetchStudentByToken = (
      sessionId: string,
      token: string
    ): Effect.Effect<SessionStudentRow | undefined, ApiDatabaseError, DbClient> =>
      Effect.gen(function*() {
        const rows = yield* runDb(
          db
            .select()
            .from(sessionStudents)
            .where(and(eq(sessionStudents.sessionId, sessionId), eq(sessionStudents.token, token)))
            .limit(1)
        )
        return rows[0]
      })

    const fetchWritableAttempt = (
      code: string,
      token: string
    ): Effect.Effect<
      Pick<SessionStudentRow, "id">,
      | SessionNotFoundError
      | SessionStudentNotFoundError
      | SessionAlreadySubmittedError
      | SessionClosedError
      | ApiDatabaseError,
      DbClient
    > =>
      Effect.gen(function*() {
        const [sessionRow] = yield* runDb(
          db.select({
            status: examSessions.status,
            closesAt: examSessions.closesAt,
            durationMinutes: examSessions.durationMinutes,
            student: {
              id: sessionStudents.id,
              joinedAt: sessionStudents.joinedAt,
              submittedAt: sessionStudents.submittedAt
            }
          })
            .from(examSessions)
            .leftJoin(
              sessionStudents,
              and(eq(sessionStudents.sessionId, examSessions.id), eq(sessionStudents.token, token))
            )
            .where(eq(examSessions.sessionCode, code))
            .limit(1)
        )
        if (!sessionRow) {
          return yield* Effect.fail(new SessionNotFoundError({ code }))
        }
        const studentRow = sessionRow.student
        if (!studentRow) {
          return yield* Effect.fail(new SessionStudentNotFoundError({ token }))
        }
        if (studentRow.submittedAt !== null) {
          return yield* Effect.fail(new SessionAlreadySubmittedError({ token }))
        }
        if (!acceptsWrites(sessionRow, studentRow, new Date())) {
          return yield* Effect.fail(new SessionClosedError({ code }))
        }
        return studentRow
      })

    const summarize = (
      rows: ReadonlyArray<SessionRow>,
      now: Date
    ): Effect.Effect<ReadonlyArray<TeacherSessionSummary>, ApiDatabaseError, DbClient> =>
      Effect.gen(function*() {
        if (rows.length === 0) return []
        const sessionIds = rows.map((row) => row.id)
        const classIds = [...new Set(rows.map((row) => row.classId))]
        const [classRows, studentRows, resultRows] = yield* Effect.all([
          runDb(db.select().from(classes).where(inArray(classes.id, classIds))),
          runDb(
            db.select({
              sessionId: sessionStudents.sessionId,
              joinedCount: count(),
              submittedCount: count(sessionStudents.submittedAt)
            }).from(sessionStudents).where(inArray(sessionStudents.sessionId, sessionIds))
              .groupBy(sessionStudents.sessionId)
          ),
          runDb(
            db.select({
              sessionId: sessionResults.sessionId,
              gradedCount: countDistinct(sessionResults.sessionStudentId)
            }).from(sessionResults).where(inArray(sessionResults.sessionId, sessionIds))
              .groupBy(sessionResults.sessionId)
          )
        ])
        const classNames = new Map(classRows.map((row) => [row.id, row.name]))
        const participation = new Map(studentRows.map((row) => [row.sessionId, row]))
        const grades = new Map(resultRows.map((row) => [row.sessionId, row.gradedCount]))
        return [...rows]
          .sort((a, b) => toTime(b.opensAt) - toTime(a.opensAt))
          .map((row) => {
            const students = participation.get(row.id)
            return toSessionSummary(row, now, classNames.get(row.classId) ?? null, {
              joinedCount: students?.joinedCount ?? 0,
              submittedCount: students?.submittedCount ?? 0,
              gradedCount: grades.get(row.id) ?? 0
            })
          })
      })

    const fetchOwnedSession = (
      userId: string,
      sessionId: string
    ): Effect.Effect<SessionRow, TeacherSessionNotFoundError | ApiDatabaseError, DbClient> =>
      Effect.gen(function*() {
        const sessionRows = yield* runDb(
          db.select().from(examSessions).where(eq(examSessions.id, sessionId)).limit(1)
        )
        const sessionRow = sessionRows[0]
        if (!sessionRow) return yield* Effect.fail(new TeacherSessionNotFoundError({ sessionId }))
        const examRows = yield* runDb(
          db.select().from(exams).where(eq(exams.id, sessionRow.examId)).limit(1)
        )
        if (examRows[0]?.userId !== userId) {
          return yield* Effect.fail(new TeacherSessionNotFoundError({ sessionId }))
        }
        return sessionRow
      })

    const createSession: SessionServiceApi["createSession"] = (userId, examId, input) =>
      Effect.gen(function*() {
        const examRows = yield* runDb(
          db.select().from(exams).where(eq(exams.id, examId)).limit(1)
        )
        const examRow = examRows[0]
        if (!examRow || examRow.userId !== userId) {
          return yield* Effect.fail(new ExamNotFoundError({ examId }))
        }
        if (examRow.status !== "final") {
          return yield* Effect.fail(new ExamNotFinalError({ examId }))
        }
        const opensAt = new Date(input.opensAt)
        const closesAt = new Date(input.closesAt)
        if (Number.isNaN(opensAt.getTime()) || Number.isNaN(closesAt.getTime())) {
          return yield* Effect.fail(new SessionWindowInvalidError({ reason: "Tanggal sesi tidak valid" }))
        }
        if (closesAt.getTime() <= opensAt.getTime()) {
          return yield* Effect.fail(
            new SessionWindowInvalidError({ reason: "Waktu tutup harus setelah waktu buka" })
          )
        }
        const classRows = yield* runDb(
          db.select().from(classes).where(eq(classes.id, input.classId as string)).limit(1)
        )
        if (classRows[0]?.userId !== userId) {
          return yield* Effect.fail(new ClassNotFoundError({ classId: input.classId as string }))
        }
        const now = new Date()
        for (let attempt = 0; attempt < SESSION_CODE_ATTEMPTS; attempt++) {
          const inserted = yield* runDb(
            db
              .insert(examSessions)
              .values({
                id: crypto.randomUUID(),
                examId,
                classId: input.classId as string,
                sessionCode: makeSessionCode(),
                opensAt,
                closesAt,
                durationMinutes: input.durationMinutes ?? null,
                status: "scheduled",
                createdAt: now,
                updatedAt: now
              })
              .onConflictDoNothing({ target: examSessions.sessionCode })
              .returning()
          )
          const row = inserted[0]
          if (row) return toExamSession(row)
        }
        return yield* Effect.fail(
          new SessionSaveError({ cause: `No free session code after ${SESSION_CODE_ATTEMPTS} attempts` })
        )
      }).pipe(Effect.provideService(DbClient, db))

    const listExamSessions: SessionServiceApi["listExamSessions"] = (userId, examId) =>
      Effect.gen(function*() {
        const examRows = yield* runDb(
          db.select().from(exams).where(eq(exams.id, examId)).limit(1)
        )
        if (examRows[0]?.userId !== userId) {
          return yield* Effect.fail(new ExamNotFoundError({ examId }))
        }
        const sessionRows = yield* runDb(
          db.select().from(examSessions).where(eq(examSessions.examId, examId))
        )
        return yield* summarize(sessionRows, new Date())
      }).pipe(Effect.provideService(DbClient, db))

    const getSessionMonitor: SessionServiceApi["getSessionMonitor"] = (userId, sessionId) =>
      Effect.gen(function*() {
        const [monitor] = yield* runDb(
          db.select({
            session: examSessions,
            className: classes.name,
            totalQuestions: sql<
              number
            >`(select count(*) from ${questions} where ${questions.examId} = ${examSessions.examId})`
          })
            .from(examSessions)
            .innerJoin(exams, eq(exams.id, examSessions.examId))
            .leftJoin(classes, eq(classes.id, examSessions.classId))
            .where(and(eq(examSessions.id, sessionId), eq(exams.userId, userId)))
        )
        if (!monitor) return yield* Effect.fail(new TeacherSessionNotFoundError({ sessionId }))
        const sessionRow = monitor.session
        const now = new Date()
        const [studentRows, resultRows] = yield* Effect.all([
          runDb(
            db.select({
              id: sessionStudents.id,
              studentName: sessionStudents.studentName,
              identifier: sessionStudents.identifier,
              joinedAt: sessionStudents.joinedAt,
              submittedAt: sessionStudents.submittedAt,
              answers: sessionStudents.answers
            }).from(sessionStudents).where(eq(sessionStudents.sessionId, sessionId))
          ),
          runDb(
            db.select({
              sessionStudentId: sessionResults.sessionStudentId,
              score: sessionResults.score
            }).from(sessionResults).where(eq(sessionResults.sessionId, sessionId))
          )
        ])
        const scores = new Map(resultRows.map((result) => [result.sessionStudentId, result.score]))
        const students = studentRows
          .map((student): SessionMonitorStudent => ({
            id: student.id as SessionMonitorStudent["id"],
            studentName: student.studentName,
            identifier: student.identifier,
            joinedAt: toDate(student.joinedAt).toISOString(),
            submittedAt: student.submittedAt === null ? null : toDate(student.submittedAt).toISOString(),
            deadlineAt: attemptDeadline(sessionRow, toDate(student.joinedAt)).toISOString(),
            state: studentState(sessionRow, student, now),
            answeredCount: countAnswers(student.answers),
            score: scores.get(student.id) ?? null
          }))
          .sort((a, b) => a.studentName.localeCompare(b.studentName, "id"))
        return {
          session: toSessionSummary(sessionRow, now, monitor.className, {
            joinedCount: studentRows.length,
            submittedCount: studentRows.filter((student) => student.submittedAt !== null).length,
            gradedCount: scores.size
          }),
          totalQuestions: monitor.totalQuestions,
          students
        }
      }).pipe(Effect.provideService(DbClient, db))

    const closeSession: SessionServiceApi["closeSession"] = (userId, sessionId) =>
      Effect.gen(function*() {
        const sessionRow = yield* fetchOwnedSession(userId, sessionId)
        const now = new Date()
        yield* runDb(
          db
            .update(examSessions)
            .set({ status: "closed", updatedAt: now })
            .where(eq(examSessions.id, sessionRow.id))
        )
        const summaries = yield* summarize([{ ...sessionRow, status: "closed", updatedAt: now }], now)
        return summaries[0]!
      }).pipe(Effect.provideService(DbClient, db))

    const getPublicSession = (
      code: string
    ): Effect.Effect<SessionDetailResponse | null, ApiDatabaseError> =>
      Effect.gen(function*() {
        const [sessionRow] = yield* runDb(
          db.select({
            sessionCode: examSessions.sessionCode,
            durationMinutes: examSessions.durationMinutes,
            opensAt: examSessions.opensAt,
            closesAt: examSessions.closesAt,
            status: examSessions.status,
            exam: {
              id: exams.id,
              userId: exams.userId,
              title: exams.title,
              subject: exams.subject,
              subjectLabel: exams.subjectLabel,
              grade: exams.grade
            }
          }).from(examSessions)
            .innerJoin(exams, eq(exams.id, examSessions.examId))
            .where(eq(examSessions.sessionCode, code))
            .limit(1)
        )
        if (!sessionRow) return null

        const { exam } = sessionRow
        const isOpen = Date.now() >= toTime(sessionRow.opensAt)
        const questionRows = isOpen
          ? yield* runDb(
            db
              .select()
              .from(questions)
              .where(eq(questions.examId, exam.id))
          )
          : []

        Schema.decodeSync(ExamIdSchema)(exam.id)
        Schema.decodeSync(UserIdSchema)(exam.userId)
        return {
          sessionCode: sessionRow.sessionCode,
          title: exam.title,
          subject: resolveExamSubjectLabel(exam),
          grade: exam.grade,
          durationMinutes: sessionRow.durationMinutes,
          opensAt: sessionRow.opensAt instanceof Date
            ? sessionRow.opensAt.toISOString()
            : String(sessionRow.opensAt),
          closesAt: sessionRow.closesAt instanceof Date
            ? sessionRow.closesAt.toISOString()
            : String(sessionRow.closesAt),
          status: sessionRow.status,
          questions: questionRows.map((q) => questionToSessionQuestion(rowToQuestion(q)))
        }
      }).pipe(Effect.provideService(DbClient, db))

    const startSession: SessionServiceApi["startSession"] = (code, input) =>
      Effect.gen(function*() {
        const sessionRow = yield* fetchSessionByCode(code)
        const now = new Date()
        if (input.token !== undefined) {
          const existingRow = yield* fetchStudentByToken(sessionRow.id, input.token)
          if (existingRow) return toSessionAttempt(existingRow, sessionRow, now)
          if (input.studentName === undefined) {
            return yield* Effect.fail(new SessionStudentNotFoundError({ token: input.token }))
          }
        }
        if (isSessionClosed(sessionRow, now)) {
          return yield* Effect.fail(new SessionClosedError({ code }))
        }
        if (now.getTime() < toDate(sessionRow.opensAt).getTime()) {
          return yield* Effect.fail(new SessionNotOpenError({ code }))
        }
        const inserted = yield* runDb(
          db
            .insert(sessionStudents)
            .values({
              id: crypto.randomUUID(),
              sessionId: sessionRow.id,
              studentId: null,
              studentName: input.studentName ?? "Siswa",
              identifier: input.identifier ?? null,
              token: makeToken(),
              joinedAt: now,
              submittedAt: null,
              answers: null
            })
            .returning()
        )
        const row = inserted[0]
        if (!row) {
          return yield* Effect.fail(new SessionSaveError({ cause: "No row returned" }))
        }
        return toSessionAttempt(row, sessionRow, now)
      }).pipe(Effect.provideService(DbClient, db))

    const saveAnswers: SessionServiceApi["saveAnswers"] = (code, input) =>
      Effect.gen(function*() {
        const studentRow = yield* fetchWritableAttempt(code, input.token)
        const updated = yield* runDb(
          db
            .update(sessionStudents)
            .set({ answers: input.answers })
            .where(and(eq(sessionStudents.id, studentRow.id), isNull(sessionStudents.submittedAt)))
            .returning({ id: sessionStudents.id })
        )
        if (updated.length === 0) {
          return yield* Effect.fail(new SessionAlreadySubmittedError({ token: input.token }))
        }
        return { savedAt: new Date().toISOString() }
      }).pipe(Effect.provideService(DbClient, db))

    const submitSession: SessionServiceApi["submitSession"] = (code, input) =>
      Effect.gen(function*() {
        const studentRow = yield* fetchWritableAttempt(code, input.token)
        const updated = yield* runDb(
          db
            .update(sessionStudents)
            .set({ submittedAt: new Date(), answers: input.answers })
            .where(and(eq(sessionStudents.id, studentRow.id), isNull(sessionStudents.submittedAt)))
            .returning({ id: sessionStudents.id })
        )
        if (updated.length === 0) {
          return yield* Effect.fail(new SessionAlreadySubmittedError({ token: input.token }))
        }
      }).pipe(Effect.provideService(DbClient, db))

    return {
      createSession,
      listExamSessions,
      getSessionMonitor,
      closeSession,
      getPublicSession,
      startSession,
      saveAnswers,
      submitSession
    }
  })
)
