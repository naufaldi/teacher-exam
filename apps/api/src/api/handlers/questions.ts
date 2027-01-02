import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { exams, questions } from "@teacher-exam/db"
import { RegenerateQuestionInputSchema, UpdateQuestionInputSchema } from "@teacher-exam/shared"
import { and, eq, ne } from "drizzle-orm"
import { Effect, Either } from "effect"
import { annotateTrace, traceOperation, traceScores } from "../../lib/ai-tracing"
import { isAiTimeout } from "../../lib/effect-ai/errors"
import { AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import { resolveExamGrounding } from "../../lib/exam-grounding"
import { rowToQuestion } from "../../lib/question-mapper"
import { recordQuestionChange, recordReplacementUndo } from "../../lib/question-quality"
import { planReplacement } from "../../lib/question-replacement"
import { readSnapshot } from "../../lib/question-snapshot"
import { buildQuestionUpdate, hasContentEdit, hasQuestionChanges } from "../../lib/question-update"
import { TeacherExamApi } from "../definition"
import { ApiAiError, ApiConflict, ApiDatabaseError, ApiNotFound, ApiValidationError422NoDetails } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { decodeOrFail422 } from "../lib/validate-payload"
import { CurrentUser } from "../middleware/auth"
import { AiClient } from "../services/ai"
import { DbClient } from "../services/db"
import { questionsChanged } from "./discussion-effects"
import { addQuestionEffect, deleteQuestionEffect, reorderQuestionsEffect } from "./question-compose-effects"
import {
  loadOwnedQuestion,
  removeQuestionImageEffect,
  setQuestionImageEffect,
  uploadQuestionImageEffect
} from "./question-image-effects"

const REGENERATE_FAILED_MESSAGE = "Soal pengganti gagal dibuat. Coba lagi sebentar lagi."

function writeReplacement(row: typeof questions.$inferSelect, columns: Record<string, unknown>) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const [updated] = yield* runDb(db.update(questions).set(columns).where(eq(questions.id, row.id)).returning())
    if (!updated) {
      return yield* Effect.fail(new ApiDatabaseError({ error: "Question disappeared", code: "DATABASE_ERROR" }))
    }
    yield* runDb(db.update(exams).set(questionsChanged()).where(eq(exams.id, row.examId)))
    return updated
  })
}

export const QuestionsLive = HttpApiBuilder.group(TeacherExamApi, "questions", (handlers) =>
  handlers
    .handle("patchQuestion", ({ path, payload }) =>
      Effect.gen(function*() {
        const { id } = path

        const input = yield* decodeOrFail422(UpdateQuestionInputSchema, payload)

        const hasChanges = hasQuestionChanges(input)

        if (!hasChanges) {
          return yield* Effect.fail(
            new ApiValidationError422NoDetails({
              error: "No fields to update",
              code: "VALIDATION_ERROR"
            })
          )
        }

        const { db, row } = yield* loadOwnedQuestion(id)
        const updateData = buildQuestionUpdate(row, input)

        const updatedRows = yield* runDb(
          db.update(questions).set(updateData).where(eq(questions.id, id)).returning()
        )
        const updated = updatedRows[0]
        if (!updated) {
          return yield* Effect.fail(
            new ApiDatabaseError({ error: "Question disappeared", code: "DATABASE_ERROR" })
          )
        }

        yield* runDb(
          db.update(exams)
            .set(hasContentEdit(input) ? questionsChanged() : { updatedAt: new Date() })
            .where(eq(exams.id, row.examId))
        )

        yield* recordQuestionChange("edited", row, updated)

        return rowToQuestion(updated)
      }))
    .handle("regenerateQuestion", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const aiService = yield* AiClient
        const db = yield* DbClient

        const input = yield* decodeOrFail422(RegenerateQuestionInputSchema, payload)

        const ownerRows = yield* runDb(
          db
            .select({ question: questions, exam: exams })
            .from(questions)
            .innerJoin(exams, eq(questions.examId, exams.id))
            .where(and(eq(questions.id, id), eq(exams.userId, userId)))
            .limit(1)
        )

        if (!ownerRows[0]) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Question not found", code: "NOT_FOUND" })
          )
        }

        const { exam, question } = ownerRows[0]

        const siblingRows = yield* runDb(
          db
            .select()
            .from(questions)
            .where(and(eq(questions.examId, question.examId), ne(questions.id, id)))
        )

        return yield* traceOperation(
          "question.regenerate",
          Effect.gen(function*() {
            const grounding = yield* resolveExamGrounding(exam, {
              focus: question.topic ?? undefined,
              questionCount: 1
            }).pipe(
              Effect.mapError(
                () => new ApiDatabaseError({ error: "Curriculum lookup failed", code: "DATABASE_ERROR" })
              )
            )
            const original = rowToQuestion(question)
            const plan = planReplacement({
              exam,
              row: question,
              original,
              siblings: siblingRows.map((row) => rowToQuestion(row)),
              grounding,
              input
            })

            const direction = original.generationFailed === true ? undefined : input.direction
            yield* annotateTrace({ question_type: plan.type, direction, grounding: grounding.mode })

            const aiResult = yield* Effect.either(aiService.generate(plan.request))
            if (Either.isLeft(aiResult)) {
              return yield* Effect.fail(
                new ApiAiError({
                  error: isAiTimeout(aiResult.left) ? AI_TIMEOUT_MESSAGE : REGENERATE_FAILED_MESSAGE,
                  code: "AI_ERROR"
                })
              )
            }
            const generated = aiResult.right[0]
            if (generated === undefined || generated._tag !== plan.type) {
              return yield* Effect.fail(
                new ApiAiError({ error: REGENERATE_FAILED_MESSAGE, code: "AI_ERROR" })
              )
            }

            const next = plan.toQuestion(generated)
            const findings = [...(next.qualityFindings ?? [])]
            yield* traceScores("quality", {
              overall: findings.length > 0 ? 0 : 1,
              ...Object.fromEntries(findings.map((f) => [f.code, 0]))
            })
            const updated = yield* writeReplacement(question, plan.toColumns(next))
            yield* recordQuestionChange("replaced", question, updated, direction)
            return rowToQuestion(updated)
          }),
          {
            retrieval: true,
            attributes: () => ({
              subject: exam.subject ?? "custom",
              grade: exam.grade,
              exam_type: exam.examType,
              source_mode: exam.sourceMode,
              review_mode: exam.reviewMode
            })
          }
        )
      }))
    .handle("undoRegenerateQuestion", ({ path }) =>
      Effect.gen(function*() {
        const { row } = yield* loadOwnedQuestion(path.id)
        const snapshot = readSnapshot(row.payload)
        if (snapshot === undefined) {
          return yield* Effect.fail(new ApiConflict({ error: "Soal sebelumnya tidak tersedia lagi." }))
        }
        const restored = yield* writeReplacement(row, snapshot)
        yield* recordReplacementUndo(row.id)
        return rowToQuestion(restored)
      }))
    .handle("setQuestionImage", ({ path, payload }) => setQuestionImageEffect(path.id, payload))
    .handle("uploadQuestionImage", ({ path, payload }) => uploadQuestionImageEffect(path.id, payload))
    .handle("removeQuestionImage", ({ path }) => removeQuestionImageEffect(path.id))
    .handle("addQuestion", ({ path, payload }) => addQuestionEffect(path.id, payload))
    .handle("reorderQuestions", ({ path, payload }) => reorderQuestionsEffect(path.id, payload))
    .handle("deleteQuestion", ({ path }) => deleteQuestionEffect(path.id)))
