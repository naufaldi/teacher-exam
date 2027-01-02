import { exams, generationJobs, questions } from "@teacher-exam/db"
import {
  brandExamId,
  brandQuestionId,
  CreateQuestionInputSchema,
  MAX_SHEET_QUESTIONS,
  MIN_SHEET_QUESTIONS,
  type Question,
  ReorderQuestionsInputSchema
} from "@teacher-exam/shared"
import { and, eq, inArray, sql } from "drizzle-orm"
import { Effect, Either } from "effect"
import { fetchExamWithQuestions } from "../../lib/exams-query"
import { questionToRow } from "../../lib/question-mapper"
import { recordQuestionDeletion } from "../../lib/question-quality"
import { ApiValidationError422NoDetails } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { decodeOrFail422 } from "../lib/validate-payload"
import { writeBatch } from "../lib/write-batch"
import { CurrentUser } from "../middleware/auth"
import { type AppDb, DbClient } from "../services/db"
import { questionsChanged } from "./discussion-effects"
import { conflict, notFound } from "./http-errors"
import { loadOwnedQuestion } from "./question-image-effects"

type Write = Parameters<typeof writeBatch>[0][number]

interface DraftSheet {
  readonly db: AppDb
  readonly examId: string
  readonly ids: ReadonlyArray<string>
}

const SHEET_CHANGED = "Susunan soal sudah berubah. Muat ulang halaman lalu coba lagi."

const limitReached = (error: string) =>
  Effect.fail(new ApiValidationError422NoDetails({ error, code: "VALIDATION_ERROR" }))

function loadDraftSheet(examId: string) {
  return Effect.gen(function*() {
    const { userId } = yield* CurrentUser
    const db = yield* DbClient
    const [exam] = yield* runDb(
      db.select({ status: exams.status }).from(exams)
        .where(and(eq(exams.id, examId), eq(exams.userId, userId))).limit(1)
    )
    if (!exam) return yield* notFound("Exam not found")
    if (exam.status !== "draft") {
      return yield* conflict("Soal hanya bisa ditambah, dihapus, atau diurutkan selama lembar masih draf.")
    }
    const [job] = yield* runDb(
      db.select({ id: generationJobs.id }).from(generationJobs)
        .where(and(eq(generationJobs.examId, examId), inArray(generationJobs.status, ["queued", "running"])))
        .limit(1)
    )
    if (job) return yield* conflict("Soal masih dibuat. Tunggu sampai selesai.")
    const rows = yield* runDb(
      db.select({ id: questions.id }).from(questions).where(eq(questions.examId, examId)).orderBy(questions.number)
    )
    const sheet: DraftSheet = { db, examId, ids: rows.map((row) => row.id) }
    return sheet
  })
}

/** Applies the writes, renumbers 1..N and touches the exam atomically, unless the sheet changed meanwhile. */
function commitSheet({ db, examId, ids }: DraftSheet, writes: ReadonlyArray<Write>, order: ReadonlyArray<string>) {
  return Effect.gen(function*() {
    const unchanged = db.select({ id: exams.id }).from(exams).where(and(
      eq(exams.id, examId),
      eq(exams.status, "draft"),
      sql`(select count(*) from "questions" where "questions"."exam_id" = ${examId}) = ${ids.length}`,
      sql`not exists (select 1 from "questions" where "questions"."exam_id" = ${examId}
        and "questions"."id" not in (select value from json_each(${JSON.stringify(ids)})))`
    ))
    const committed = yield* Effect.either(writeBatch([
      ...writes,
      db.update(questions)
        .set({
          number: sql`(select key + 1 from json_each(${JSON.stringify(order)}) where value = "questions"."id")`
        })
        .where(eq(questions.examId, examId)),
      db.update(exams)
        .set(questionsChanged())
        .where(eq(exams.id, examId))
    ], unchanged))
    if (Either.isLeft(committed)) {
      const stillUnchanged = yield* runDb(unchanged)
      return yield* stillUnchanged.length === 0 ? conflict(SHEET_CHANGED) : Effect.fail(committed.left)
    }
    const sheet = yield* fetchExamWithQuestions(examId)
    return sheet ?? (yield* notFound("Exam not found"))
  })
}

/** Appends a teacher-written question to a draft sheet as accepted. */
export function addQuestionEffect(examId: string, payload: unknown) {
  return Effect.gen(function*() {
    const input = yield* decodeOrFail422(CreateQuestionInputSchema, payload)
    const sheet = yield* loadDraftSheet(examId)
    if (sheet.ids.length >= MAX_SHEET_QUESTIONS) {
      return yield* limitReached(`Satu lembar maksimal ${MAX_SHEET_QUESTIONS} soal.`)
    }
    const now = new Date()
    const question: Question = {
      ...input,
      id: brandQuestionId(crypto.randomUUID()),
      examId: brandExamId(examId),
      number: sheet.ids.length + 1,
      topic: null,
      difficulty: null,
      status: "accepted",
      validationStatus: null,
      validationReason: null,
      createdAt: now.toISOString()
    }
    const insert = sheet.db.insert(questions).values({
      ...questionToRow(question),
      id: question.id,
      examId,
      number: question.number,
      text: question.text,
      status: "accepted",
      createdAt: now
    })
    return yield* commitSheet(sheet, [insert], [...sheet.ids, question.id])
  })
}

/** Deletes one question from a draft sheet, keeping at least one. */
export function deleteQuestionEffect(id: string) {
  return Effect.gen(function*() {
    const { row } = yield* loadOwnedQuestion(id)
    const sheet = yield* loadDraftSheet(row.examId)
    if (!sheet.ids.includes(id)) return yield* notFound("Question not found")
    if (sheet.ids.length <= MIN_SHEET_QUESTIONS) {
      return yield* limitReached(`Satu lembar minimal ${MIN_SHEET_QUESTIONS} soal.`)
    }
    const remove = sheet.db.delete(questions).where(eq(questions.id, id))
    const updated = yield* commitSheet(sheet, [remove], sheet.ids.filter((other) => other !== id))
    yield* recordQuestionDeletion(row)
    return updated
  })
}

/** Puts every question of a draft sheet in the given order. */
export function reorderQuestionsEffect(examId: string, payload: unknown) {
  return Effect.gen(function*() {
    const { questionIds } = yield* decodeOrFail422(ReorderQuestionsInputSchema, payload)
    const sheet = yield* loadDraftSheet(examId)
    const current = new Set(sheet.ids)
    if (questionIds.length !== current.size || !questionIds.every((id) => current.has(id))) {
      return yield* conflict(SHEET_CHANGED)
    }
    return yield* commitSheet(sheet, [], questionIds)
  })
}
