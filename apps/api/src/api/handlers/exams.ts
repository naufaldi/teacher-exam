import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServerResponse from "@effect/platform/HttpServerResponse"
import { exams, questions, user } from "@teacher-exam/db"
import { duplicateExamTitle, resolveExamSubjectLabel, UpdateExamInputSchema } from "@teacher-exam/shared"
import type { ExamShareResponse, ExamWithQuestions } from "@teacher-exam/shared"
import { and, desc, eq, getTableColumns, sql } from "drizzle-orm"
import { Effect } from "effect"
import { openTrace, traceOperation } from "../../lib/ai-tracing"
import { cloneExam, COPIED_EXAM_FIELDS } from "../../lib/exam-clone"
import { buildExamUpdateData } from "../../lib/exams-mutations"
import { examHasActiveSession, fetchExamWithQuestions, toExam } from "../../lib/exams-query"
import { getGenerateStreamResponse } from "../../lib/generation-job-service"
import { buildPembahasanPrompt } from "../../lib/pembahasan-prompt"
import { mapQuestionRow, rowToQuestion } from "../../lib/question-mapper"
import { readSnapshot, withoutSnapshot } from "../../lib/question-snapshot"
import { validateExamCurriculum } from "../../lib/validate-exam-curriculum"
import { TeacherExamApi } from "../definition"
import {
  ApiDatabaseError,
  ApiDiscussionExists,
  ApiExamNotFinal,
  ApiFinalizeNotAllowed,
  ApiNotFound
} from "../errors/http"
import { runDb } from "../lib/db-effect"
import { runDiscussionSse } from "../lib/sse-discussion"
import { decodeOrFail422 } from "../lib/validate-payload"
import { writeBatch } from "../lib/write-batch"
import { CurrentUser } from "../middleware/auth"
import { AiClient } from "../services/ai"
import { DbClient } from "../services/db"
import { saveDiscussion } from "./discussion-effects"

const requireOwnedExam = (id: string, userId: string) =>
  Effect.gen(function*() {
    const db = yield* DbClient
    const examRows = yield* runDb(
      db
        .select()
        .from(exams)
        .where(and(eq(exams.id, id), eq(exams.userId, userId)))
        .limit(1)
    )
    const examRow = examRows[0]
    if (!examRow) {
      return yield* Effect.fail(
        new ApiNotFound({ error: "Exam not found", code: "NOT_FOUND" })
      )
    }
    return examRow
  })

export const ExamsLive = HttpApiBuilder.group(TeacherExamApi, "exams", (handlers) =>
  handlers
    .handle("listExams", () =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const db = yield* DbClient
        const accepted = and(
          eq(questions.examId, exams.id),
          sql`(${exams.status} = 'draft' or ${eq(questions.status, "accepted")})`
        )
        const rows = yield* runDb(
          db
            .select({
              ...getTableColumns(exams),
              questionCount: sql<number>`(select count(*) from ${questions} where ${accepted})`
            })
            .from(exams)
            .where(eq(exams.userId, userId))
            .orderBy(desc(exams.createdAt))
        )
        return rows.map((row) => ({ ...toExam(row), questionCount: row.questionCount }))
      }))
    .handle("getExam", ({ path, urlParams }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        const examRows = yield* runDb(
          db
            .select()
            .from(exams)
            .where(eq(exams.id, id))
            .limit(1)
        )

        const examRow = examRows[0]
        if (!examRow) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Exam not found", code: "NOT_FOUND" })
          )
        }

        const isOwner = examRow.userId === userId
        const isPublicBankSheet = examRow.isPublic &&
          examRow.status === "final" &&
          examRow.bankedAt !== null

        if (!isOwner && (!isPublicBankSheet || (yield* examHasActiveSession(examRow.id)))) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Exam not found", code: "NOT_FOUND" })
          )
        }

        const questionRows = yield* runDb(
          db.select().from(questions).where(eq(questions.examId, id)).orderBy(questions.number)
        )

        const exam = toExam(examRow)
        const includeInvalid = urlParams.includeInvalid === "true"
        const mappedQuestions = includeInvalid ? questionRows.map((q) => mapQuestionRow(q)) : []
        const questionsForExam = includeInvalid
          ? mappedQuestions.flatMap((entry) => entry._tag === "question" ? [entry.question] : [])
          : questionRows.map((q) => rowToQuestion(q))
        const invalidQuestions = includeInvalid
          ? mappedQuestions.flatMap((entry) => entry._tag === "invalid" ? [entry.invalid] : [])
          : []
        if (!isOwner) {
          const { userId: _ownerId, ...redacted } = exam
          const result: ExamWithQuestions = {
            ...redacted,
            questions: questionsForExam,
            ...(invalidQuestions.length > 0 ? { invalidQuestions } : {})
          }
          return result
        }
        const failedQuestionNumbers = questionsForExam
          .filter((q) => q.generationFailed === true)
          .map((q) => q.number)
        const result: ExamWithQuestions = {
          ...exam,
          questions: questionsForExam,
          ...(invalidQuestions.length > 0 ? { invalidQuestions } : {}),
          ...(failedQuestionNumbers.length > 0
            ? { generationIncomplete: true, failedQuestionNumbers }
            : {})
        }
        return result
      }))
    .handle("patchExam", ({ path, payload, urlParams }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        const input = yield* decodeOrFail422(UpdateExamInputSchema, payload)

        const current = yield* requireOwnedExam(id, userId)

        const updateData: Record<string, unknown> = { updatedAt: new Date(), ...buildExamUpdateData(input, current) }

        const updatedRows = yield* runDb(
          db.update(exams).set(updateData).where(and(eq(exams.id, id), eq(exams.userId, userId))).returning()
        )

        const updatedRow = updatedRows[0]
        if (!updatedRow) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Exam not found", code: "NOT_FOUND" })
          )
        }

        if (urlParams.excludeQuestions === "true") return toExam(updatedRow)

        const questionRows = yield* runDb(
          db.select().from(questions).where(eq(questions.examId, id)).orderBy(questions.number)
        )

        return {
          ...toExam(updatedRow),
          questions: questionRows.map((q) => rowToQuestion(q))
        }
      }))
    .handle("deleteExam", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        yield* requireOwnedExam(id, userId)

        yield* runDb(
          db.delete(exams).where(and(eq(exams.id, id), eq(exams.userId, userId)))
        )
        return undefined
      }))
    .handle("duplicateExam", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        const examRow = yield* requireOwnedExam(id, userId)

        const sourceQuestions = yield* runDb(
          db.select().from(questions).where(eq(questions.examId, id)).orderBy(questions.number)
        )

        const newExamId = yield* cloneExam(examRow, sourceQuestions, {
          ownerId: userId,
          copy: COPIED_EXAM_FIELDS,
          overrides: { title: duplicateExamTitle(examRow) },
          questionStatus: "keep"
        })

        const newExamWithQuestions = yield* fetchExamWithQuestions(newExamId)
        if (!newExamWithQuestions) {
          return yield* Effect.fail(
            new ApiDatabaseError({
              error: "Failed to retrieve duplicated exam",
              code: "DATABASE_ERROR"
            })
          )
        }
        return newExamWithQuestions
      }))
    .handle("shareExam", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        const examRow = yield* requireOwnedExam(id, userId)

        const slug = examRow.publicShareSlug ?? crypto.randomUUID()
        const publishedAt = examRow.publishedAt ?? new Date()

        yield* runDb(
          db
            .update(exams)
            .set({
              isPublic: true,
              publicShareSlug: slug,
              publishedAt,
              updatedAt: new Date()
            })
            .where(and(eq(exams.id, id), eq(exams.userId, userId)))
        )

        const result: ExamShareResponse = {
          slug,
          publicUrlPath: `/share/${slug}`,
          publishedAt: publishedAt.toISOString()
        }
        return result
      }))
    .handle("unshareExam", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        yield* requireOwnedExam(id, userId)

        yield* runDb(
          db
            .update(exams)
            .set({
              publicShareSlug: null,
              publishedAt: null,
              updatedAt: new Date()
            })
            .where(and(eq(exams.id, id), eq(exams.userId, userId)))
        )
      }))
    .handle("validateCurriculum", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const aiService = yield* AiClient

        const result = yield* traceOperation("exam.validate", validateExamCurriculum(id, userId, aiService), {
          retrieval: true
        }).pipe(
          Effect.mapError(
            () =>
              new ApiDatabaseError({
                error: "Curriculum lookup failed",
                code: "DATABASE_ERROR"
              })
          )
        )
        if (!result) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Exam not found", code: "NOT_FOUND" })
          )
        }
        return result
      }))
    .handle("finalizeExam", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        const [examRows, questionRows] = yield* Effect.all([
          runDb(
            db.select().from(exams).where(and(eq(exams.id, id), eq(exams.userId, userId))).limit(1)
          ),
          runDb(db.select().from(questions).where(eq(questions.examId, id)))
        ])

        if (!examRows[0]) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Exam not found", code: "NOT_FOUND" })
          )
        }

        if (questionRows.length === 0) {
          return yield* Effect.fail(
            new ApiFinalizeNotAllowed({
              error: "Exam has no questions to finalize",
              code: "FINALIZE_NOT_ALLOWED",
              details: { pendingCount: 0, rejectedCount: 0 }
            })
          )
        }

        const mapped = questionRows.map((q) => rowToQuestion(q))
        const failedQuestionNumbers = mapped
          .filter((q) => q.generationFailed === true)
          .map((q) => q.number)
          .sort((a, b) => a - b)
        if (failedQuestionNumbers.length > 0) {
          return yield* Effect.fail(
            new ApiFinalizeNotAllowed({
              error: `Soal nomor ${
                failedQuestionNumbers.join(", ")
              } belum berhasil dibuat. Buat ulang atau tulis soal itu sebelum finalisasi.`,
              code: "FINALIZE_NOT_ALLOWED",
              details: { pendingCount: 0, rejectedCount: 0, failedQuestionNumbers }
            })
          )
        }

        const pendingCount = questionRows.filter((q) => q.status === "pending").length
        const rejectedCount = questionRows.filter((q) => q.status === "rejected").length

        if (pendingCount > 0 || rejectedCount > 0) {
          const flaggedCount = mapped.filter((q) =>
            q.status !== "accepted" && (q.qualityFindings?.length ?? 0) > 0
          ).length
          if (examRows[0]?.reviewMode === "fast" && flaggedCount > 0) {
            return yield* Effect.fail(
              new ApiFinalizeNotAllowed({
                error: "Terima atau ganti soal yang perlu ditinjau sebelum finalisasi.",
                code: "FINALIZE_NOT_ALLOWED",
                details: { pendingCount: flaggedCount, rejectedCount: 0 }
              })
            )
          }
          if (examRows[0]?.reviewMode === "fast") {
            yield* runDb(
              db.update(questions).set({ status: "accepted" }).where(eq(questions.examId, id))
            )
          } else {
            return yield* Effect.fail(
              new ApiFinalizeNotAllowed({
                error: "Not all questions are accepted",
                code: "FINALIZE_NOT_ALLOWED",
                details: { pendingCount, rejectedCount }
              })
            )
          }
        }

        yield* writeBatch(
          questionRows.filter((q) => readSnapshot(q.payload) !== undefined).map((row) =>
            db.update(questions).set({ payload: withoutSnapshot(row.payload) }).where(eq(questions.id, row.id))
          )
        )

        yield* runDb(
          db
            .update(exams)
            .set({
              status: "final",
              schoolName: sql<
                string | null
              >`coalesce(nullif(trim(${exams.schoolName}), ''), (select nullif(trim(${user.school}), '') from ${user} where ${user.id} = ${userId}))`,
              bankedAt: new Date(),
              isPublic: true,
              updatedAt: new Date()
            })
            .where(and(eq(exams.id, id), eq(exams.userId, userId)))
        )

        const result = yield* fetchExamWithQuestions(id)
        if (!result) {
          return yield* Effect.fail(
            new ApiDatabaseError({
              error: "Failed to retrieve finalized exam",
              code: "DATABASE_ERROR"
            })
          )
        }
        return result
      }))
    .handle("saveDiscussion", ({ path, payload }) => saveDiscussion(path.id, payload))
    .handleRaw("discussionExam", ({ path, urlParams }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const aiService = yield* AiClient
        const db = yield* DbClient

        const exam = yield* requireOwnedExam(id, userId)

        if (exam.status !== "final") {
          return yield* Effect.fail(
            new ApiExamNotFinal({
              error: "Exam must be finalized before generating discussion",
              code: "EXAM_NOT_FINAL"
            })
          )
        }

        if (exam.discussionMd !== null && urlParams.replace !== "true") {
          return yield* Effect.fail(
            new ApiDiscussionExists({
              error: "Discussion already exists for this exam",
              code: "DISCUSSION_ALREADY_EXISTS"
            })
          )
        }

        const questionRows = yield* runDb(
          db.select().from(questions).where(eq(questions.examId, id)).orderBy(questions.number)
        )

        const { system, user } = buildPembahasanPrompt({
          exam: {
            subject: resolveExamSubjectLabel({
              subject: exam.subject,
              subjectLabel: exam.subjectLabel
            }),
            grade: exam.grade,
            examType: exam.examType ?? "formatif"
          },
          questions: questionRows.map((q) => rowToQuestion(q))
        })

        return HttpServerResponse.fromWeb(runDiscussionSse(
          aiService.streamDiscussion({ system, user }),
          (discussionMd) =>
            Effect.gen(function*() {
              yield* runDb(
                db
                  .update(exams)
                  .set({ discussionMd, discussionStale: false, updatedAt: new Date() })
                  .where(and(eq(exams.id, id), eq(exams.userId, userId)))
              )
              const updated = yield* fetchExamWithQuestions(id)
              return JSON.stringify(updated ?? { error: "Failed to retrieve updated exam" })
            }).pipe(Effect.provideService(DbClient, db)),
          openTrace("exam.discussion", {
            subject: exam.subject ?? "custom",
            grade: exam.grade,
            exam_type: exam.examType,
            questions_count: questionRows.length,
            replaces: exam.discussionMd !== null
          })
        ))
      }))
    .handle("generateStream", ({ path }: { path: { id: string } }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const payload = yield* getGenerateStreamResponse(userId, id)
        if (!payload) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Exam not found", code: "NOT_FOUND" })
          )
        }
        return payload
      })))
