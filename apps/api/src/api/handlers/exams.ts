import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServerResponse from "@effect/platform/HttpServerResponse"
import { exams, questions, user } from "@teacher-exam/db"
import { duplicateExamTitle, resolveExamSubjectLabel, UpdateExamInputSchema } from "@teacher-exam/shared"
import type { ExamWithQuestions } from "@teacher-exam/shared"
import { and, desc, eq, getTableColumns, sql } from "drizzle-orm"
import { Effect } from "effect"
import { openTrace, traceOperation } from "../../lib/ai-tracing"
import { cloneExam, COPIED_EXAM_FIELDS } from "../../lib/exam-clone"
import { buildExamUpdateData } from "../../lib/exams-mutations"
import {
  examHasActiveSession,
  failedNumbers,
  fetchExamWithQuestions,
  fetchQuestionRows,
  fetchQuestions,
  generationGaps,
  ownedExam,
  requireOwnedExam,
  toExam
} from "../../lib/exams-query"
import { getGenerateStreamResponse } from "../../lib/generation-job-service"
import { buildPembahasanPrompt } from "../../lib/pembahasan-prompt"
import { mapQuestionRow, rowToQuestion } from "../../lib/question-mapper"
import { readSnapshot, withoutSnapshot } from "../../lib/question-snapshot"
import { validateExamCurriculum } from "../../lib/validate-exam-curriculum"
import { TeacherExamApi } from "../definition"
import { ApiDiscussionExists, ApiExamNotFinal, ApiFinalizeNotAllowed } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { findOne, userContext } from "../lib/route-kit"
import { runDiscussionSse } from "../lib/sse-discussion"
import { decodeOrFail422 } from "../lib/validate-payload"
import { writeBatch } from "../lib/write-batch"
import { CurrentUser } from "../middleware/auth"
import { AiClient } from "../services/ai"
import { DbClient } from "../services/db"
import { saveDiscussion } from "./discussion-effects"
import { databaseError, notFound } from "./http-errors"

const examNotFound = notFound("Exam not found")

const reloadExam = (id: string, error: string) =>
  Effect.flatMap(fetchExamWithQuestions(id), (exam) => exam ? Effect.succeed(exam) : databaseError(error))

const cannotFinalize = (error: string, pendingCount = 0, rejectedCount = 0, failedQuestionNumbers?: Array<number>) =>
  Effect.fail(
    new ApiFinalizeNotAllowed({
      error,
      code: "FINALIZE_NOT_ALLOWED",
      details: { pendingCount, rejectedCount, ...(failedQuestionNumbers ? { failedQuestionNumbers } : {}) }
    })
  )

export const ExamsLive = HttpApiBuilder.group(TeacherExamApi, "exams", (handlers) =>
  handlers
    .handle("listExams", () =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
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
        const { db, userId } = yield* userContext
        const examRow = yield* findOne(
          db.select().from(exams).where(eq(exams.id, path.id)).limit(1),
          "Exam not found"
        )
        const isOwner = examRow.userId === userId
        const isPublicBankSheet = examRow.isPublic && examRow.status === "final" && examRow.bankedAt !== null
        if (!isOwner && (!isPublicBankSheet || (yield* examHasActiveSession(examRow.id)))) {
          return yield* examNotFound
        }

        const questionRows = yield* fetchQuestionRows(path.id)
        const mapped = urlParams.includeInvalid === "true" ? questionRows.map((q) => mapQuestionRow(q)) : undefined
        const list = mapped
          ? mapped.flatMap((entry) => entry._tag === "question" ? [entry.question] : [])
          : questionRows.map((q) => rowToQuestion(q))
        const invalidQuestions = mapped?.flatMap((entry) => entry._tag === "invalid" ? [entry.invalid] : []) ?? []
        const exam = toExam(examRow)
        const { userId: _, ...redacted } = exam
        const result: ExamWithQuestions = {
          ...(isOwner ? exam : redacted),
          questions: list,
          ...(invalidQuestions.length > 0 ? { invalidQuestions } : {}),
          ...(isOwner ? generationGaps(list) : {})
        }
        return result
      }))
    .handle("patchExam", ({ path, payload, urlParams }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const input = yield* decodeOrFail422(UpdateExamInputSchema, payload)
        const current = yield* requireOwnedExam(path.id)
        const exam = toExam(
          yield* findOne(
            db.update(exams).set({ updatedAt: new Date(), ...buildExamUpdateData(input, current) })
              .where(ownedExam(path.id, userId)).returning(),
            "Exam not found"
          )
        )
        if (urlParams.excludeQuestions === "true") return exam
        return { ...exam, questions: yield* fetchQuestions(path.id) }
      }))
    .handle("deleteExam", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* findOne(
          db.delete(exams).where(ownedExam(path.id, userId)).returning({ id: exams.id }),
          "Exam not found"
        )
      }))
    .handle("duplicateExam", ({ path }) =>
      Effect.gen(function*() {
        const examRow = yield* requireOwnedExam(path.id)
        const newExamId = yield* cloneExam(examRow, yield* fetchQuestionRows(path.id), {
          ownerId: examRow.userId,
          copy: COPIED_EXAM_FIELDS,
          overrides: { title: duplicateExamTitle(examRow) },
          questionStatus: "keep"
        })
        return yield* reloadExam(newExamId, "Failed to retrieve duplicated exam")
      }))
    .handle("shareExam", ({ path }) =>
      Effect.gen(function*() {
        const db = yield* DbClient
        const examRow = yield* requireOwnedExam(path.id)
        const slug = examRow.publicShareSlug ?? crypto.randomUUID()
        const publishedAt = examRow.publishedAt ?? new Date()
        yield* runDb(
          db.update(exams)
            .set({ isPublic: true, publicShareSlug: slug, publishedAt, updatedAt: new Date() })
            .where(ownedExam(path.id, examRow.userId))
        )
        return { slug, publicUrlPath: `/share/${slug}`, publishedAt: publishedAt.toISOString() }
      }))
    .handle("unshareExam", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* findOne(
          db.update(exams).set({ publicShareSlug: null, publishedAt: null, updatedAt: new Date() })
            .where(ownedExam(path.id, userId)).returning({ id: exams.id }),
          "Exam not found"
        )
      }))
    .handle("validateCurriculum", ({ path }) =>
      Effect.gen(function*() {
        const aiService = yield* AiClient
        const result = yield* traceOperation("exam.validate", validateExamCurriculum(path.id, aiService), {
          retrieval: true
        }).pipe(Effect.catchAll(() => databaseError("Curriculum lookup failed")))
        return result ?? (yield* examNotFound)
      }))
    .handle("finalizeExam", ({ path: { id } }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const examRow = yield* requireOwnedExam(id)
        const questionRows = yield* fetchQuestionRows(id)
        if (questionRows.length === 0) return yield* cannotFinalize("Exam has no questions to finalize")

        const mapped = questionRows.map((q) => rowToQuestion(q))
        const failed = failedNumbers(mapped)
        if (failed.length > 0) {
          return yield* cannotFinalize(
            `Soal nomor ${failed.join(", ")} belum berhasil dibuat. Buat ulang atau tulis soal itu sebelum finalisasi.`,
            0,
            0,
            failed
          )
        }

        const pendingCount = questionRows.filter((q) => q.status === "pending").length
        const rejectedCount = questionRows.filter((q) => q.status === "rejected").length
        if (pendingCount > 0 || rejectedCount > 0) {
          if (examRow.reviewMode !== "fast") {
            return yield* cannotFinalize("Not all questions are accepted", pendingCount, rejectedCount)
          }
          const flaggedCount = mapped.filter((q) =>
            q.status !== "accepted" && (q.qualityFindings?.length ?? 0) > 0
          ).length
          if (flaggedCount > 0) {
            return yield* cannotFinalize(
              "Terima atau ganti soal yang perlu ditinjau sebelum finalisasi.",
              flaggedCount
            )
          }
          yield* runDb(db.update(questions).set({ status: "accepted" }).where(eq(questions.examId, id)))
        }

        yield* writeBatch(
          questionRows.filter((q) => readSnapshot(q.payload) !== undefined).map((row) =>
            db.update(questions).set({ payload: withoutSnapshot(row.payload) }).where(eq(questions.id, row.id))
          )
        )
        yield* runDb(
          db.update(exams)
            .set({
              status: "final",
              schoolName: sql<
                string | null
              >`coalesce(nullif(trim(${exams.schoolName}), ''), (select nullif(trim(${user.school}), '') from ${user} where ${user.id} = ${userId}))`,
              bankedAt: new Date(),
              isPublic: true,
              updatedAt: new Date()
            })
            .where(ownedExam(id, userId))
        )
        return yield* reloadExam(id, "Failed to retrieve finalized exam")
      }))
    .handle("saveDiscussion", ({ path, payload }) => saveDiscussion(path.id, payload))
    .handleRaw("discussionExam", ({ path: { id }, urlParams }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const aiService = yield* AiClient
        const exam = yield* requireOwnedExam(id)
        if (exam.status !== "final") {
          return yield* new ApiExamNotFinal({
            error: "Exam must be finalized before generating discussion",
            code: "EXAM_NOT_FINAL"
          })
        }
        if (exam.discussionMd !== null && urlParams.replace !== "true") {
          return yield* new ApiDiscussionExists({
            error: "Discussion already exists for this exam",
            code: "DISCUSSION_ALREADY_EXISTS"
          })
        }

        const list = yield* fetchQuestions(id)
        const { system, user } = buildPembahasanPrompt({
          exam: {
            subject: resolveExamSubjectLabel({ subject: exam.subject, subjectLabel: exam.subjectLabel }),
            grade: exam.grade,
            examType: exam.examType ?? "formatif"
          },
          questions: list
        })

        return HttpServerResponse.fromWeb(runDiscussionSse(
          aiService.streamDiscussion({ system, user }),
          (discussionMd) =>
            Effect.gen(function*() {
              yield* runDb(
                db.update(exams)
                  .set({ discussionMd, discussionStale: false, updatedAt: new Date() })
                  .where(ownedExam(id, userId))
              )
              const updated = yield* fetchExamWithQuestions(id)
              return JSON.stringify(updated ?? { error: "Failed to retrieve updated exam" })
            }).pipe(Effect.provideService(DbClient, db)),
          openTrace("exam.discussion", {
            subject: exam.subject ?? "custom",
            grade: exam.grade,
            exam_type: exam.examType,
            questions_count: list.length,
            replaces: exam.discussionMd !== null
          })
        ))
      }))
    .handle("generateStream", ({ path }: { path: { id: string } }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        return (yield* getGenerateStreamResponse(userId, path.id)) ?? (yield* examNotFound)
      })))
