import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { exams, examSessions, questions, sessionResults, sessionStudents } from "@teacher-exam/db"
import type { ExamId, SessionId, SessionResult, SessionResultsResponse } from "@teacher-exam/shared"
import { and, desc, eq, sql } from "drizzle-orm"
import { Effect } from "effect"
import { rowToQuestion } from "../../lib/question-mapper"
import { TeacherExamApi } from "../definition"
import { runDb } from "../lib/db-effect"
import { computeStats, gradeAnswers } from "../lib/grading"
import { findOne, userContext, writeOne } from "../lib/route-kit"
import { acceptsWrites } from "../lib/session-timing"
import type { AppDb } from "../services/db"
import { forbidden } from "./http-errors"

type ResultRow = typeof sessionResults.$inferSelect

const RESULT_ROWS_PER_INSERT = 7

const toResult = (row: ResultRow) =>
  ({
    ...row,
    answers: row.answers ?? [],
    gradedAt: row.gradedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  }) as SessionResult

const toResponse = (
  sessionId: string,
  exam: { id: string; title: string },
  rows: ReadonlyArray<ResultRow>
): SessionResultsResponse => {
  const results = rows.map((row) => toResult(row))
  return {
    sessionId: sessionId as SessionId,
    examId: exam.id as ExamId,
    examTitle: exam.title,
    results,
    stats: computeStats(results)
  }
}

const ownedExam = (db: AppDb, examId: string, userId: string) =>
  Effect.flatMap(
    runDb(
      db.select({ id: exams.id, title: exams.title }).from(exams)
        .where(and(eq(exams.id, examId), eq(exams.userId, userId)))
    ),
    ([exam]) => exam ? Effect.succeed(exam) : forbidden(`Exam ${examId} not owned`)
  )

const findSession = (db: AppDb, id: string) => db.select().from(examSessions).where(eq(examSessions.id, id))
const findResult = (db: AppDb, id: string) => db.select().from(sessionResults).where(eq(sessionResults.id, id))

const ownedSession = (id: string) =>
  Effect.gen(function*() {
    const { db, userId } = yield* userContext
    const session = yield* findOne(findSession(db, id), `Session ${id} not found`)
    return { db, session, exam: yield* ownedExam(db, session.examId, userId) }
  })

const ownedResult = (id: string) =>
  Effect.gen(function*() {
    const { db, userId } = yield* userContext
    const result = yield* findOne(findResult(db, id), `Result ${id} not found`)
    const [session] = yield* runDb(findSession(db, result.sessionId))
    if (!session) return yield* forbidden(`Exam ${result.examId} not owned`)
    yield* ownedExam(db, session.examId, userId)
    return { db, result }
  })

export const ResultsLive = HttpApiBuilder.group(TeacherExamApi, "results", (handlers) =>
  handlers
    .handle("listResultsByExam", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const exam = yield* ownedExam(db, path.id, userId)
        const latest = db.select({ id: examSessions.id }).from(examSessions)
          .where(eq(examSessions.examId, exam.id))
          .orderBy(
            desc(sql`exists (select 1 from ${sessionResults} where ${sessionResults.sessionId} = ${examSessions.id})`),
            desc(examSessions.createdAt),
            sql`${examSessions}.rowid`
          )
          .limit(1)
        const rows = yield* runDb(
          db.select({ sessionId: examSessions.id, result: sessionResults }).from(examSessions)
            .leftJoin(sessionResults, eq(sessionResults.sessionId, examSessions.id))
            .where(eq(examSessions.id, latest))
            .orderBy(sql`${sessionResults}.rowid`)
        )
        return toResponse(rows[0]?.sessionId ?? "", exam, rows.flatMap(({ result }) => result ? [result] : []))
      }))
    .handle("gradeSession", ({ path }) =>
      Effect.gen(function*() {
        const { db, session } = yield* ownedSession(path.sessionId)
        const key = (yield* runDb(db.select().from(questions).where(eq(questions.examId, session.examId))))
          .map((q) => rowToQuestion(q))
          .sort((a, b) => a.number - b.number)
        const attempts = yield* runDb(
          db.select().from(sessionStudents).where(eq(sessionStudents.sessionId, session.id))
        )
        const now = new Date()
        const existing = yield* runDb(
          db.select({ id: sessionResults.sessionStudentId }).from(sessionResults)
            .where(eq(sessionResults.sessionId, session.id))
        )
        const done = new Set(existing.map((row) => row.id))
        const rows = attempts
          .filter((a) =>
            !done.has(a.id) &&
            (a.submittedAt !== null || (a.answers !== null && !acceptsWrites(session, a.joinedAt, now)))
          )
          .map((a) => ({
            id: crypto.randomUUID(),
            sessionStudentId: a.id,
            sessionId: session.id,
            examId: session.examId,
            studentName: a.studentName,
            ...gradeAnswers(key, a.answers),
            gradedStatus: "auto" as const,
            gradedAt: now,
            createdAt: now,
            updatedAt: now
          }))
        for (let start = 0; start < rows.length; start += RESULT_ROWS_PER_INSERT) {
          yield* runDb(
            db.insert(sessionResults).values(rows.slice(start, start + RESULT_ROWS_PER_INSERT))
              .onConflictDoNothing({ target: sessionResults.sessionStudentId })
          )
        }
        return { gradedCount: rows.length }
      }))
    .handle("listResults", ({ path }) =>
      Effect.gen(function*() {
        const { db, exam, session } = yield* ownedSession(path.sessionId)
        const rows = yield* runDb(db.select().from(sessionResults).where(eq(sessionResults.sessionId, session.id)))
        return toResponse(session.id, exam, rows)
      }))
    .handle("getResult", ({ path }) => Effect.map(ownedResult(path.id), ({ result }) => toResult(result)))
    .handle("gradeResult", ({ path, payload }) =>
      Effect.gen(function*() {
        const { db } = yield* ownedResult(path.id)
        const now = new Date()
        yield* runDb(
          db.update(sessionResults).set({ ...payload, gradedStatus: "manual", gradedAt: now, updatedAt: now })
            .where(eq(sessionResults.id, path.id))
        )
        return toResult(yield* writeOne(findResult(db, path.id), "Grading save failed: No row returned"))
      })))
