import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { questions } from "@teacher-exam/db"
import { RegenerateQuestionInputSchema, UpdateQuestionInputSchema } from "@teacher-exam/shared"
import { and, eq, ne } from "drizzle-orm"
import { Effect, Either } from "effect"
import { annotateTrace, traceOperation, traceScores } from "../../lib/ai-tracing"
import { isAiTimeout } from "../../lib/effect-ai/errors"
import { AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import { resolveExamGrounding } from "../../lib/exam-grounding"
import { requireOwnedQuestion } from "../../lib/exams-query"
import { rowToQuestion } from "../../lib/question-mapper"
import { recordQuestionChange, recordReplacementUndo } from "../../lib/question-quality"
import { planReplacement } from "../../lib/question-replacement"
import { readSnapshot } from "../../lib/question-snapshot"
import { buildQuestionUpdate, hasContentEdit, hasQuestionChanges } from "../../lib/question-update"
import { TeacherExamApi } from "../definition"
import { runDb } from "../lib/db-effect"
import { aiError, rejected } from "../lib/exam-errors"
import { decodeOrFail422 } from "../lib/validate-payload"
import { AiClient } from "../services/ai"
import { conflict, databaseError } from "./http-errors"
import { addQuestionEffect, deleteQuestionEffect, reorderQuestionsEffect } from "./question-compose-effects"
import {
  removeQuestionImageEffect,
  setQuestionImageEffect,
  uploadQuestionImageEffect,
  writeQuestion
} from "./question-image-effects"

const REGENERATE_FAILED_MESSAGE = "Soal pengganti gagal dibuat. Coba lagi sebentar lagi."

export const QuestionsLive = HttpApiBuilder.group(TeacherExamApi, "questions", (handlers) =>
  handlers
    .handle("patchQuestion", ({ path, payload }) =>
      Effect.gen(function*() {
        const input = yield* decodeOrFail422(UpdateQuestionInputSchema, payload)
        if (!hasQuestionChanges(input)) return yield* rejected("No fields to update")
        const { row } = yield* requireOwnedQuestion(path.id)
        const updated = yield* writeQuestion(row, buildQuestionUpdate(row, input), hasContentEdit(input))
        yield* recordQuestionChange("edited", row, updated)
        return rowToQuestion(updated)
      }))
    .handle("regenerateQuestion", ({ path, payload }) =>
      Effect.gen(function*() {
        const aiService = yield* AiClient
        const input = yield* decodeOrFail422(RegenerateQuestionInputSchema, payload)
        const { db, exam, row: question } = yield* requireOwnedQuestion(path.id)
        const siblingRows = yield* runDb(
          db.select().from(questions).where(and(eq(questions.examId, question.examId), ne(questions.id, path.id)))
        )

        return yield* traceOperation(
          "question.regenerate",
          Effect.gen(function*() {
            const grounding = yield* resolveExamGrounding(exam, {
              focus: question.topic ?? undefined,
              questionCount: 1
            }).pipe(Effect.catchAll(() => databaseError("Curriculum lookup failed")))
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
              return yield* aiError(isAiTimeout(aiResult.left) ? AI_TIMEOUT_MESSAGE : REGENERATE_FAILED_MESSAGE)
            }
            const generated = aiResult.right[0]
            if (generated === undefined || generated._tag !== plan.type) {
              return yield* aiError(REGENERATE_FAILED_MESSAGE)
            }

            const next = plan.toQuestion(generated)
            const findings = [...(next.qualityFindings ?? [])]
            yield* traceScores("quality", {
              overall: findings.length > 0 ? 0 : 1,
              ...Object.fromEntries(findings.map((f) => [f.code, 0]))
            })
            const updated = yield* writeQuestion(question, plan.toColumns(next))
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
        const { row } = yield* requireOwnedQuestion(path.id)
        const snapshot = readSnapshot(row.payload)
        if (snapshot === undefined) return yield* conflict("Soal sebelumnya tidak tersedia lagi.")
        const restored = yield* writeQuestion(row, snapshot)
        yield* recordReplacementUndo(row.id)
        return rowToQuestion(restored)
      }))
    .handle("setQuestionImage", ({ path, payload }) => setQuestionImageEffect(path.id, payload))
    .handle("uploadQuestionImage", ({ path, payload }) => uploadQuestionImageEffect(path.id, payload))
    .handle("removeQuestionImage", ({ path }) => removeQuestionImageEffect(path.id))
    .handle("addQuestion", ({ path, payload }) => addQuestionEffect(path.id, payload))
    .handle("reorderQuestions", ({ path, payload }) => reorderQuestionsEffect(path.id, payload))
    .handle("deleteQuestion", ({ path }) => deleteQuestionEffect(path.id)))
