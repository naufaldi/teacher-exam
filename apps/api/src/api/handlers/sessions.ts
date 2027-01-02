import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { classes, exams, examSessions, questions, sessionResults, sessionStudents } from "@teacher-exam/db"
import { resolveExamSubjectLabel } from "@teacher-exam/shared"
import type {
  ExamSession,
  Question,
  SessionAttempt,
  SessionMonitorStudent,
  SessionQuestion,
  SubmitSessionInput,
  TeacherSessionSummary
} from "@teacher-exam/shared"
import { and, count, countDistinct, eq, inArray, isNull, sql } from "drizzle-orm"
import { Effect, Match } from "effect"
import { rowToQuestion } from "../../lib/question-mapper"
import { TeacherExamApi } from "../definition"
import { ApiExamNotFinal, ApiSessionUnavailable } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { findOne, userContext } from "../lib/route-kit"
import { acceptsWrites, attemptDeadline, effectiveSessionStatus } from "../lib/session-timing"
import { type AppDb, DbClient } from "../services/db"
import { badRequest, conflict, databaseError, notFound } from "./http-errors"

type SessionRow = typeof examSessions.$inferSelect
type Counts = Pick<TeacherSessionSummary, "joinedCount" | "submittedCount" | "gradedCount">

const CODE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const CODE_ATTEMPTS = 5

const makeSessionCode = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.getRandomValues(new Uint32Array(1))[0]! % CODE_ALPHABET.length])
    .join("")

const toSession = (row: SessionRow) =>
  ({
    ...row,
    opensAt: row.opensAt.toISOString(),
    closesAt: row.closesAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  }) as ExamSession

const toSummary = (row: SessionRow, now: Date, className: string | null, counts: Counts): TeacherSessionSummary => ({
  ...toSession(row),
  effectiveStatus: effectiveSessionStatus(row, now),
  className,
  ...counts
})

const toAttempt = (row: typeof sessionStudents.$inferSelect, session: SessionRow, now: Date) =>
  ({
    ...row,
    joinedAt: row.joinedAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    deadlineAt: attemptDeadline(session, row.joinedAt).toISOString(),
    serverNow: now.toISOString(),
    answers: row.answers ?? {}
  }) as SessionAttempt

const countAnswers = (answers: unknown) =>
  answers === null || typeof answers !== "object" || Array.isArray(answers) ? 0 : Object.keys(answers).length

function toPublicQuestion(question: Question): SessionQuestion {
  const { id, number, text } = question
  return Match.value(question).pipe(
    Match.tag("mcq_single", "mcq_multi", ({ _tag, options }) => ({ id, number, _tag, text, options })),
    Match.tag("true_false", ({ _tag, statements }) => ({
      id,
      number,
      _tag,
      text,
      statements: statements.map((s) => ({ text: s.text }))
    })),
    Match.exhaustive
  )
}

const ownedExam = (db: AppDb, id: string, userId: string) =>
  findOne(
    db.select({ status: exams.status }).from(exams).where(and(eq(exams.id, id), eq(exams.userId, userId))),
    `Exam ${id} not found`
  )
const sessionMissing = (id: string) => `Session ${id} not found`
const noEnrollment = notFound("Enrollment not found")
const alreadySubmitted = conflict("Session already submitted")
const sessionClosed = Effect.fail(
  new ApiSessionUnavailable({ error: "Sesi ujian sudah ditutup", code: "SESSION_CLOSED" })
)
const sessionNotOpen = Effect.fail(
  new ApiSessionUnavailable({ error: "Sesi ujian belum dibuka", code: "SESSION_NOT_OPEN" })
)

/** Adds class names and participation counts, newest session first. */
const summarize = (db: AppDb, rows: ReadonlyArray<SessionRow>, now: Date) =>
  Effect.gen(function*() {
    if (rows.length === 0) return []
    const ids = rows.map((row) => row.id)
    const [classRows, attemptRows, resultRows] = yield* Effect.all([
      runDb(
        db.select({ id: classes.id, name: classes.name }).from(classes)
          .where(inArray(classes.id, [...new Set(rows.map((row) => row.classId))]))
      ),
      runDb(
        db.select({ id: sessionStudents.sessionId, joined: count(), submitted: count(sessionStudents.submittedAt) })
          .from(sessionStudents).where(inArray(sessionStudents.sessionId, ids)).groupBy(sessionStudents.sessionId)
      ),
      runDb(
        db.select({ id: sessionResults.sessionId, graded: countDistinct(sessionResults.sessionStudentId) })
          .from(sessionResults).where(inArray(sessionResults.sessionId, ids)).groupBy(sessionResults.sessionId)
      )
    ])
    const names = new Map(classRows.map((row) => [row.id, row.name]))
    const attempts = new Map(attemptRows.map((row) => [row.id, row]))
    const grades = new Map(resultRows.map((row) => [row.id, row.graded]))
    return [...rows].sort((a, b) => b.opensAt.getTime() - a.opensAt.getTime()).map((row) =>
      toSummary(row, now, names.get(row.classId) ?? null, {
        joinedCount: attempts.get(row.id)?.joined ?? 0,
        submittedCount: attempts.get(row.id)?.submitted ?? 0,
        gradedCount: grades.get(row.id) ?? 0
      })
    )
  })

/** Stores answers on an attempt that is still open, optionally marking it submitted. */
const writeAnswers = (code: string, { answers, token }: SubmitSessionInput, submit: boolean) =>
  Effect.gen(function*() {
    const db = yield* DbClient
    const found = yield* findOne(
      db.select({
        status: examSessions.status,
        closesAt: examSessions.closesAt,
        durationMinutes: examSessions.durationMinutes,
        attempt: {
          id: sessionStudents.id,
          joinedAt: sessionStudents.joinedAt,
          submittedAt: sessionStudents.submittedAt
        }
      }).from(examSessions)
        .leftJoin(
          sessionStudents,
          and(eq(sessionStudents.sessionId, examSessions.id), eq(sessionStudents.token, token))
        )
        .where(eq(examSessions.sessionCode, code)).limit(1),
      sessionMissing(code)
    )
    const { attempt } = found
    if (!attempt) return yield* noEnrollment
    if (attempt.submittedAt !== null) return yield* alreadySubmitted
    const now = new Date()
    if (!acceptsWrites(found, attempt.joinedAt, now)) return yield* sessionClosed
    const updated = yield* runDb(
      db.update(sessionStudents).set(submit ? { submittedAt: now, answers } : { answers })
        .where(and(eq(sessionStudents.id, attempt.id), isNull(sessionStudents.submittedAt)))
        .returning({ id: sessionStudents.id })
    )
    if (updated.length === 0) return yield* alreadySubmitted
  })

export const SessionsLive = HttpApiBuilder.group(TeacherExamApi, "sessions", (handlers) =>
  handlers
    .handle("createSession", ({ path: { id: examId }, payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const exam = yield* ownedExam(db, examId, userId)
        if (exam.status !== "final") {
          return yield* Effect.fail(
            new ApiExamNotFinal({ error: `Exam ${examId} is not final`, code: "EXAM_NOT_FINAL" })
          )
        }
        const opensAt = new Date(payload.opensAt)
        const closesAt = new Date(payload.closesAt)
        if (Number.isNaN(opensAt.getTime()) || Number.isNaN(closesAt.getTime())) {
          return yield* badRequest("Tanggal sesi tidak valid")
        }
        if (closesAt <= opensAt) return yield* badRequest("Waktu tutup harus setelah waktu buka")
        const { classId } = payload
        yield* findOne(
          db.select({ id: classes.id }).from(classes).where(and(eq(classes.id, classId), eq(classes.userId, userId))),
          `Class ${classId} not found`
        )
        const now = new Date()
        for (let i = 0; i < CODE_ATTEMPTS; i++) {
          const [row] = yield* runDb(
            db.insert(examSessions).values({
              id: crypto.randomUUID(),
              examId,
              classId,
              sessionCode: makeSessionCode(),
              opensAt,
              closesAt,
              durationMinutes: payload.durationMinutes ?? null,
              status: "scheduled",
              createdAt: now,
              updatedAt: now
            }).onConflictDoNothing({ target: examSessions.sessionCode }).returning()
          )
          if (row) return toSession(row)
        }
        return yield* databaseError(`Session save failed: No free session code after ${CODE_ATTEMPTS} attempts`)
      }))
    .handle("listExamSessions", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* ownedExam(db, path.id, userId)
        const rows = yield* runDb(db.select().from(examSessions).where(eq(examSessions.examId, path.id)))
        return yield* summarize(db, rows, new Date())
      }))
    .handle("getSessionMonitor", ({ path: { sessionId } }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const { className, session, totalQuestions } = yield* findOne(
          db.select({
            session: examSessions,
            className: classes.name,
            totalQuestions: sql<
              number
            >`(select count(*) from ${questions} where ${questions.examId} = ${examSessions.examId})`
          }).from(examSessions)
            .innerJoin(exams, eq(exams.id, examSessions.examId))
            .leftJoin(classes, eq(classes.id, examSessions.classId))
            .where(and(eq(examSessions.id, sessionId), eq(exams.userId, userId))),
          sessionMissing(sessionId)
        )
        const now = new Date()
        const [attempts, results] = yield* Effect.all([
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
            db.select({ id: sessionResults.sessionStudentId, score: sessionResults.score }).from(sessionResults)
              .where(eq(sessionResults.sessionId, sessionId))
          )
        ])
        const scores = new Map(results.map((r) => [r.id, r.score]))
        const students = attempts.map(({ answers, joinedAt, submittedAt, ...attempt }) =>
          ({
            ...attempt,
            joinedAt: joinedAt.toISOString(),
            submittedAt: submittedAt?.toISOString() ?? null,
            deadlineAt: attemptDeadline(session, joinedAt).toISOString(),
            state: submittedAt !== null
              ? "submitted"
              : acceptsWrites(session, joinedAt, now)
              ? "in_progress"
              : "expired",
            answeredCount: countAnswers(answers),
            score: scores.get(attempt.id) ?? null
          }) as SessionMonitorStudent
        ).sort((a, b) => a.studentName.localeCompare(b.studentName, "id"))
        const counts = {
          joinedCount: attempts.length,
          submittedCount: attempts.filter((a) => a.submittedAt !== null).length,
          gradedCount: scores.size
        }
        return { session: toSummary(session, now, className, counts), totalQuestions, students }
      }))
    .handle("closeSession", ({ path: { sessionId } }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const now = new Date()
        const owned = db.select({ id: exams.id }).from(exams).where(eq(exams.userId, userId))
        const row = yield* findOne(
          db.update(examSessions).set({ status: "closed", updatedAt: now })
            .where(and(eq(examSessions.id, sessionId), inArray(examSessions.examId, owned))).returning(),
          sessionMissing(sessionId)
        )
        return (yield* summarize(db, [row], now))[0]!
      })))

export const PublicSessionsLive = HttpApiBuilder.group(TeacherExamApi, "publicSessions", (handlers) =>
  handlers
    .handle("getPublicSession", ({ path }) =>
      Effect.gen(function*() {
        const db = yield* DbClient
        const { closesAt, exam, opensAt, ...session } = yield* findOne(
          db.select({
            sessionCode: examSessions.sessionCode,
            durationMinutes: examSessions.durationMinutes,
            opensAt: examSessions.opensAt,
            closesAt: examSessions.closesAt,
            status: examSessions.status,
            exam: {
              id: exams.id,
              title: exams.title,
              subject: exams.subject,
              subjectLabel: exams.subjectLabel,
              grade: exams.grade
            }
          }).from(examSessions)
            .innerJoin(exams, eq(exams.id, examSessions.examId))
            .where(eq(examSessions.sessionCode, path.code)).limit(1),
          "Session not found"
        )
        const rows = Date.now() >= opensAt.getTime()
          ? yield* runDb(db.select().from(questions).where(eq(questions.examId, exam.id)))
          : []
        return {
          ...session,
          title: exam.title,
          subject: resolveExamSubjectLabel(exam),
          grade: exam.grade,
          opensAt: opensAt.toISOString(),
          closesAt: closesAt.toISOString(),
          questions: rows.map((q) => toPublicQuestion(rowToQuestion(q)))
        }
      }))
    .handle("startSession", ({ path: { code }, payload }) =>
      Effect.gen(function*() {
        const db = yield* DbClient
        const session = yield* findOne(
          db.select().from(examSessions).where(eq(examSessions.sessionCode, code)).limit(1),
          sessionMissing(code)
        )
        const now = new Date()
        if (payload.token !== undefined) {
          const [existing] = yield* runDb(
            db.select().from(sessionStudents)
              .where(and(eq(sessionStudents.sessionId, session.id), eq(sessionStudents.token, payload.token)))
              .limit(1)
          )
          if (existing) return toAttempt(existing, session, now)
          if (payload.studentName === undefined) return yield* noEnrollment
        }
        const status = effectiveSessionStatus(session, now)
        if (status === "closed") return yield* sessionClosed
        if (status === "scheduled") return yield* sessionNotOpen
        const [row] = yield* runDb(
          db.insert(sessionStudents).values({
            id: crypto.randomUUID(),
            sessionId: session.id,
            studentId: null,
            studentName: payload.studentName ?? "Siswa",
            identifier: payload.identifier ?? null,
            token: `tok_${crypto.randomUUID()}`,
            joinedAt: now,
            submittedAt: null,
            answers: null
          }).returning()
        )
        if (!row) return yield* badRequest("Enroll failed: No row returned")
        return toAttempt(row, session, now)
      }))
    .handle("saveSessionAnswers", ({ path, payload }) =>
      Effect.map(writeAnswers(path.code, payload, false), () => ({ ok: true, savedAt: new Date().toISOString() })))
    .handle("submitSession", ({ path, payload }) =>
      Effect.as(writeAnswers(path.code, payload, true), { ok: true })))
