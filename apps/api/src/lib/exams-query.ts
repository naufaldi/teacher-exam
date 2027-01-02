import { exams, examSessions, questions } from "@teacher-exam/db"
import { brandExamId, brandUserId, normalizeExamType, normalizeStoredExamDate } from "@teacher-exam/shared"
import type { Exam, ExamWithQuestions, PublicExam, PublicExamWithQuestions, Question } from "@teacher-exam/shared"
import { and, eq, type SQL, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { findOne, userContext } from "../api/lib/route-kit"
import { DbClient } from "../api/services/db"
import { rowToQuestion } from "./question-mapper"

type ExamRow = typeof exams.$inferSelect

const iso = (value: Date) => value instanceof Date ? value.toISOString() : String(value)
const isoOrNull = (value: Date | null) => value instanceof Date ? value.toISOString() : value ?? null

function examContent(row: ExamRow): Omit<PublicExam, "publishedAt"> {
  return {
    id: brandExamId(row.id),
    title: row.title,
    subject: row.subject ?? null,
    subjectLabel: row.subjectLabel ?? null,
    grade: row.grade,
    difficulty: row.difficulty,
    topics: row.topics as Array<string>,
    reviewMode: row.reviewMode,
    status: row.status,
    schoolName: row.schoolName ?? null,
    academicYear: row.academicYear ?? null,
    semester: (row.semester as Exam["semester"]) ?? null,
    examType: normalizeExamType(row.examType),
    examDate: normalizeStoredExamDate(row.examDate),
    durationMinutes: row.durationMinutes ?? null,
    instructions: row.instructions ?? null,
    classContext: row.classContext ?? null,
    discussionMd: row.discussionMd ?? null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

export function toExam(row: ExamRow): Exam & Pick<ExamWithQuestions, "discussionMd"> {
  return {
    ...examContent(row),
    userId: brandUserId(row.userId),
    ...(row.discussionStale ? { discussionStale: true } : {}),
    bankedAt: isoOrNull(row.bankedAt),
    publishedAt: isoOrNull(row.publishedAt)
  }
}

/** Numbers of the placeholders left by a partial generation. */
export const failedNumbers = (list: ReadonlyArray<Question>) =>
  list.filter((q) => q.generationFailed === true).map((q) => q.number)

/** Marks an exam whose generation left placeholders. */
export function generationGaps(list: ReadonlyArray<Question>) {
  const failedQuestionNumbers = failedNumbers(list)
  return failedQuestionNumbers.length > 0 ? { generationIncomplete: true, failedQuestionNumbers } : {}
}

/** Matches exam `id` only when `userId` owns it. */
export const ownedExam = (id: string, userId: string) => and(eq(exams.id, id), eq(exams.userId, userId))

const ownedExamQuery = (id: string) =>
  Effect.map(userContext, ({ db, userId }) => db.select().from(exams).where(ownedExam(id, userId)).limit(1))

/** The signed-in user's exam, or undefined. */
export function findOwnedExam(id: string) {
  return Effect.gen(function*() {
    const [row] = yield* runDb(yield* ownedExamQuery(id))
    return row
  })
}

/** The signed-in user's exam, or a 404 carrying `error`. */
export function requireOwnedExam(id: string, error = "Exam not found") {
  return Effect.gen(function*() {
    return yield* findOne(yield* ownedExamQuery(id), error)
  })
}

/** The signed-in user's question with its exam, or a 404. */
export function requireOwnedQuestion(id: string) {
  return Effect.gen(function*() {
    const { db, userId } = yield* userContext
    const { exam, question } = yield* findOne(
      db.select({ question: questions, exam: exams })
        .from(questions)
        .innerJoin(exams, eq(questions.examId, exams.id))
        .where(and(eq(questions.id, id), eq(exams.userId, userId)))
        .limit(1),
      "Question not found"
    )
    return { db, row: question, exam }
  })
}

/** Question rows of an exam in sheet order. */
export function fetchQuestionRows(examId: string, filter?: SQL) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    return yield* runDb(
      db.select().from(questions).where(and(eq(questions.examId, examId), filter)).orderBy(questions.number)
    )
  })
}

/** Questions of an exam in sheet order. */
export const fetchQuestions = (examId: string) =>
  Effect.map(fetchQuestionRows(examId), (rows) => rows.map((q) => rowToQuestion(q)))

export function fetchExamWithQuestions(
  examId: string
): Effect.Effect<ExamWithQuestions | null, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const [examRow] = yield* runDb(db.select().from(exams).where(eq(exams.id, examId)).limit(1))
    if (!examRow) return null
    const mapped = yield* fetchQuestions(examId)
    return { ...toExam(examRow), questions: mapped, ...generationGaps(mapped) }
  })
}

/** Matches sessions of `examId` that are neither closed nor past their closing time. */
export const activeSession = (examId: string | SQL) =>
  sql`"exam_sessions"."exam_id" = ${examId} and "exam_sessions"."status" != 'closed' and "exam_sessions"."closes_at" > ${Date.now()}`

export function examHasActiveSession(examId: string): Effect.Effect<boolean, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rows = yield* runDb(
      db.select({ id: examSessions.id }).from(examSessions).where(activeSession(examId)).limit(1)
    )
    return rows.length > 0
  })
}

export function fetchPublicExamWithQuestions(
  slug: string
): Effect.Effect<PublicExamWithQuestions | null, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const [examRow] = yield* runDb(db.select().from(exams).where(eq(exams.publicShareSlug, slug)).limit(1))
    if (!examRow || !examRow.isPublic || examRow.publishedAt === null) return null
    if (yield* examHasActiveSession(examRow.id)) return null
    const accepted = (yield* fetchQuestions(examRow.id)).filter((q) => q.status === "accepted")
    return { ...examContent(examRow), publishedAt: iso(examRow.publishedAt), questions: accepted }
  })
}
