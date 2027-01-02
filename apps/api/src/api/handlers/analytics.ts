import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { classes, exams, examSessions, questions, sessionResults, sessionStudents } from "@teacher-exam/db"
import type { ClassId, ExamId, QuestionAnalytics, QuestionResult } from "@teacher-exam/shared"
import { count, eq, inArray } from "drizzle-orm"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { runDb } from "../lib/db-effect"
import { averageScore } from "../lib/grading"
import { findOne, userContext } from "../lib/route-kit"
import type { AppDb } from "../services/db"
import { forbidden } from "./http-errors"

type ResultRow = typeof sessionResults.$inferSelect

const BANDS = [["0-59", 0, 59], ["60-69", 60, 69], ["70-79", 70, 79], ["80-100", 80, 100]] as const

function perQuestion(results: ReadonlyArray<ResultRow>, limit: number): Array<QuestionAnalytics> {
  const totals = new Map<string, Omit<QuestionResult, "isCorrect"> & { correct: number; answeredCount: number }>()
  for (const result of results) {
    for (const { isCorrect, number, questionId, type } of (result.answers ?? []) as Array<QuestionResult>) {
      const total = totals.get(questionId) ?? { questionId, number, type, correct: 0, answeredCount: 0 }
      total.correct += isCorrect ? 1 : 0
      total.answeredCount += 1
      totals.set(questionId, total)
    }
  }
  return [...totals.values()]
    .sort((a, b) => a.number - b.number)
    .slice(0, limit > 0 ? limit : undefined)
    .map(({ correct, ...total }) => ({ ...total, correctRate: Math.round((correct / total.answeredCount) * 100) }))
}

const resultsOf = (db: AppDb, sessionIds: Array<string>) =>
  sessionIds.length > 0
    ? runDb(db.select().from(sessionResults).where(inArray(sessionResults.sessionId, sessionIds)))
    : Effect.succeed<Array<ResultRow>>([])

export const AnalyticsLive = HttpApiBuilder.group(TeacherExamApi, "analytics", (handlers) =>
  handlers
    .handle("getExamAnalytics", ({ path: { id } }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const exam = yield* findOne(db.select().from(exams).where(eq(exams.id, id)), `Exam ${id} not found`)
        if (exam.userId !== userId) return yield* forbidden(`Exam ${id} not owned`)
        const sessionIds = (yield* runDb(
          db.select({ id: examSessions.id }).from(examSessions).where(eq(examSessions.examId, id))
        )).map((s) => s.id)
        const results = yield* resultsOf(db, sessionIds)
        const [joined] = sessionIds.length > 0
          ? yield* runDb(
            db.select({ total: count() }).from(sessionStudents).where(inArray(sessionStudents.sessionId, sessionIds))
          )
          : []
        const [asked] = yield* runDb(db.select({ total: count() }).from(questions).where(eq(questions.examId, id)))
        const scores = results.map((r) => r.score)
        return {
          examId: id as ExamId,
          examTitle: exam.title,
          sessionCount: sessionIds.length,
          participantCount: results.length,
          averageScore: averageScore(scores),
          completionRate: joined?.total ? Math.min(100, Math.round((results.length / joined.total) * 100)) : 0,
          scoreDistribution: BANDS.map(([range, min, max]) => ({
            range,
            count: scores.filter((s) => s >= min && s <= max).length
          })),
          perQuestion: perQuestion(results, asked?.total ?? 0)
        }
      }))
    .handle("getClassAnalytics", ({ path: { id } }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const cls = yield* findOne(db.select().from(classes).where(eq(classes.id, id)), `Class ${id} not found`)
        if (cls.userId !== userId) return yield* forbidden(`Class ${id} not owned`)
        const sessions = yield* runDb(
          db.select({ id: examSessions.id, examId: examSessions.examId }).from(examSessions)
            .where(eq(examSessions.classId, id))
        )
        const scores = (yield* resultsOf(db, sessions.map((s) => s.id))).map((r) => r.score)
        return {
          classId: id as ClassId,
          className: cls.name,
          examCount: new Set(sessions.map((s) => s.examId)).size,
          participantCount: scores.length,
          averageScore: averageScore(scores)
        }
      })))
