import { exams, questions, user } from "@teacher-exam/db"
import type { BankSheet, BankSort, BrowseBankSheetsQuery, PublicBankSheet } from "@teacher-exam/shared"
import { brandExamId, brandUserId, normalizeExamType } from "@teacher-exam/shared"
import { and, desc, eq, isNotNull, or, type SQL, sql, type SQLWrapper } from "drizzle-orm"
import { Effect } from "effect"
import { DbClient } from "../services/db"
import { runDb } from "./db-effect"
import { findOne } from "./route-kit"

const sheetColumns = {
  id: exams.id,
  userId: exams.userId,
  title: exams.title,
  subject: exams.subject,
  subjectLabel: exams.subjectLabel,
  grade: exams.grade,
  difficulty: exams.difficulty,
  topics: exams.topics,
  examType: exams.examType,
  isPublic: exams.isPublic,
  bankedAt: exams.bankedAt,
  updatedAt: exams.updatedAt,
  createdAt: exams.createdAt
}

type SheetRow = {
  readonly exam: Pick<typeof exams.$inferSelect, keyof typeof sheetColumns>
  readonly questionCount: number
  readonly authorName: string
}

/** Matches exams that were finalized into the bank. */
export const inBank = and(eq(exams.status, "final"), isNotNull(exams.bankedAt))
export const inPublicBank = and(inBank, eq(exams.isPublic, true))

const acceptedCount = (id: SQLWrapper) =>
  sql<number>`(select count(*) from ${questions}
    where ${eq(questions.examId, id)} and ${eq(questions.status, "accepted")})`

function sheetOrder(sort: BankSort | undefined, sheet: Record<"difficulty" | "createdAt" | "bankedAt", SQLWrapper>) {
  if (sort === "kesulitan") {
    return sql`CASE ${sheet.difficulty}
      WHEN 'mudah' THEN 1
      WHEN 'sedang' THEN 2
      WHEN 'sulit' THEN 3
      ELSE 4 END ASC`
  }
  return desc(sort === "terpopuler" ? sheet.createdAt : sheet.bankedAt)
}

function browseFilters(query: BrowseBankSheetsQuery): Array<SQL | undefined> {
  const search = `%${query.search?.toLowerCase()}%`
  return [
    query.subject ? eq(exams.subject, query.subject) : undefined,
    query.grade !== undefined ? eq(exams.grade, query.grade) : undefined,
    query.difficulty ? eq(exams.difficulty, query.difficulty) : undefined,
    query.topic
      ? sql`EXISTS (SELECT 1 FROM json_each(${exams.topics}) WHERE instr(LOWER(json_each.value), LOWER(${query.topic.trim()})) > 0)`
      : undefined,
    query.search
      ? or(
        sql`LOWER(${exams.title}) LIKE ${search}`,
        sql`EXISTS (
          SELECT 1 FROM ${questions}
          WHERE ${questions.examId} = ${exams.id}
          AND LOWER(${questions.text}) LIKE ${search}
        )`
      )
      : undefined
  ]
}

function sheetContent({ exam, questionCount }: SheetRow): Omit<BankSheet, "userId"> {
  const { bankedAt, createdAt, examType, updatedAt, userId: _, ...content } = exam
  return {
    ...content,
    id: brandExamId(exam.id),
    examType: normalizeExamType(examType),
    status: "final",
    questionCount,
    bankedAt: (bankedAt ?? updatedAt).toISOString(),
    createdAt: createdAt.toISOString()
  }
}

export const toBankSheet = (row: SheetRow): BankSheet => ({
  ...sheetContent(row),
  userId: brandUserId(row.exam.userId)
})

export const toPublicBankSheet = (row: SheetRow): PublicBankSheet => ({
  ...sheetContent(row),
  authorName: row.authorName
})

/** One page of banked sheets in `scope`, counted and read in two queries. */
export function browseSheets<T>(
  scope: SQL | undefined,
  query: BrowseBankSheetsQuery,
  toSheet: (row: SheetRow) => T
) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const page = query.page ?? 1
    const limit = query.limit ?? 20
    const where = and(scope, ...browseFilters(query))
    const [counted] = yield* runDb(
      db.select({ count: sql<number>`count(*)` }).from(exams).innerJoin(user, eq(exams.userId, user.id)).where(where)
    )
    const sheets = db.select({ exam: sheetColumns, authorName: user.name })
      .from(exams)
      .innerJoin(user, eq(exams.userId, user.id))
      .where(where)
      .orderBy(sheetOrder(query.sort, exams))
      .limit(limit)
      .offset((page - 1) * limit)
      .as("sheets")
    const rows = yield* runDb(
      db.select({ authorName: sheets.authorName, exam: sheets.exam, questionCount: acceptedCount(sheets.exam.id) })
        .from(sheets)
        .orderBy(sheetOrder(query.sort, sheets.exam))
    )
    return { data: rows.map((row) => toSheet(row)), total: counted?.count ?? 0, page, limit }
  })
}

/** One banked sheet in `scope`, or a 404. */
export function findSheet(id: string, scope: SQL | undefined) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    return yield* findOne(
      db.select({ exam: sheetColumns, authorName: user.name, questionCount: acceptedCount(exams.id) })
        .from(exams)
        .innerJoin(user, eq(exams.userId, user.id))
        .where(and(eq(exams.id, id), scope))
        .limit(1),
      `Bank sheet ${id} not found`
    )
  })
}
