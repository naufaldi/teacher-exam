import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { exams, questions } from "@teacher-exam/db"
import { RegenerateQuestionInputSchema, resolveExamSubjectLabel, UpdateQuestionInputSchema } from "@teacher-exam/shared"
import { and, eq, ne } from "drizzle-orm"
import { Effect, Either, Schema } from "effect"
import { selectChosenBabText } from "../../curriculum/bab-index.js"
import { validateGeneratedQuestionLatex } from "../../lib/latex-validator.js"
import { normalizeMatematikaLatexField } from "../../lib/normalize-matematika-latex.js"
import { buildRegeneratePrompt } from "../../lib/prompt"
import { rowToQuestion } from "../../lib/question-mapper"
import { buildQuestionUpdate, hasQuestionChanges } from "../../lib/question-update"
import { TeacherExamApi } from "../definition"
import {
  ApiAiError,
  ApiDatabaseError,
  ApiNotFound,
  ApiValidationError422,
  ApiValidationError422NoDetails
} from "../errors/http"
import { runDb } from "../lib/db-effect"
import { CurrentUser } from "../middleware/auth"
import { AiClient } from "../services/ai"
import { CurriculumService } from "../services/curriculum-service"
import { DbClient } from "../services/db"
import { removeQuestionImageEffect, setQuestionImageEffect, uploadQuestionImageEffect } from "./question-image-effects"

const REGENERATE_FAILED_MESSAGE = "Soal pengganti gagal dibuat. Coba lagi sebentar lagi."

export const QuestionsLive = HttpApiBuilder.group(TeacherExamApi, "questions", (handlers) =>
  handlers
    .handle("patchQuestion", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const db = yield* DbClient

        const decode = Schema.decodeUnknownEither(UpdateQuestionInputSchema)
        const parsed = decode(payload)
        if (parsed._tag === "Left") {
          return yield* Effect.fail(
            new ApiValidationError422({
              error: "Validation failed",
              code: "VALIDATION_ERROR",
              details: String(parsed.left)
            })
          )
        }
        const input = parsed.right

        const hasChanges = hasQuestionChanges(input)

        if (!hasChanges) {
          return yield* Effect.fail(
            new ApiValidationError422NoDetails({
              error: "No fields to update",
              code: "VALIDATION_ERROR"
            })
          )
        }

        const ownerRows = yield* runDb(
          db
            .select({ questionId: questions.id, examUserId: exams.userId })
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

        const existingRows = yield* runDb(
          db.select().from(questions).where(eq(questions.id, id)).limit(1)
        )

        if (!existingRows[0]) {
          return yield* Effect.fail(
            new ApiNotFound({ error: "Question not found", code: "NOT_FOUND" })
          )
        }

        const updateData = buildQuestionUpdate(existingRows[0], input)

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
          db.update(exams).set({ updatedAt: new Date() }).where(eq(exams.id, existingRows[0].examId))
        )

        return rowToQuestion(updated)
      }))
    .handle("regenerateQuestion", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const { id } = path
        const aiService = yield* AiClient
        const db = yield* DbClient

        const decode = Schema.decodeUnknownEither(RegenerateQuestionInputSchema)
        const parsed = decode(payload)
        if (parsed._tag === "Left") {
          return yield* Effect.fail(
            new ApiValidationError422({
              error: "Validation failed",
              code: "VALIDATION_ERROR",
              details: String(parsed.left)
            })
          )
        }
        const input = parsed.right
        const hint = input.hint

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
            .select({ text: questions.text })
            .from(questions)
            .where(and(eq(questions.examId, question.examId), ne(questions.id, id)))
        )

        const siblingTexts = siblingRows.map((r) => r.text)
        const examSubjectLabel = resolveExamSubjectLabel({
          subject: exam.subject,
          subjectLabel: exam.subjectLabel
        })
        const isMatematika = exam.subject === "matematika" || examSubjectLabel === "Matematika"
        const curriculum = yield* CurriculumService
        const curriculumText = exam.subject
          ? selectChosenBabText(
            yield* curriculum.getText(exam.subject, exam.grade).pipe(
              Effect.mapError(
                () => new ApiDatabaseError({ error: "Curriculum lookup failed", code: "DATABASE_ERROR" })
              )
            ),
            exam.topics
          )
          : (exam.freeTopic ?? "")
        const { system, user } = buildRegeneratePrompt({
          grade: exam.grade,
          subjectLabel: examSubjectLabel,
          ...(exam.subject !== null ? { examSubject: exam.subject } : {}),
          topic: question.topic ?? exam.topics[0] ?? examSubjectLabel,
          difficulty: question.difficulty ?? exam.difficulty,
          siblingTexts,
          hint,
          curriculumText
        })

        const aiResult = yield* Effect.either(aiService.generate({ system, user, expectedCount: 1 }))
        if (Either.isLeft(aiResult)) {
          return yield* Effect.fail(
            new ApiAiError({ error: REGENERATE_FAILED_MESSAGE, code: "AI_ERROR" })
          )
        }
        const result = aiResult.right

        if (result.length === 0 || !result[0]) {
          return yield* Effect.fail(
            new ApiAiError({ error: REGENERATE_FAILED_MESSAGE, code: "AI_ERROR" })
          )
        }

        let generated = result[0]
        if (generated._tag !== "mcq_single") {
          return yield* Effect.fail(
            new ApiAiError({ error: REGENERATE_FAILED_MESSAGE, code: "AI_ERROR" })
          )
        }

        if (isMatematika) {
          generated = {
            ...generated,
            text: normalizeMatematikaLatexField(generated.text),
            option_a: normalizeMatematikaLatexField(generated.option_a),
            option_b: normalizeMatematikaLatexField(generated.option_b),
            option_c: normalizeMatematikaLatexField(generated.option_c),
            option_d: normalizeMatematikaLatexField(generated.option_d)
          }
        }

        const latexResult = isMatematika
          ? validateGeneratedQuestionLatex(generated)
          : { _tag: "valid" as const }
        const validationReason = latexResult._tag === "invalid"
          ? `LaTeX validation failed: ${latexResult.reason}`
          : null

        const updatedRows = yield* runDb(
          db
            .update(questions)
            .set({
              type: "mcq_single",
              text: generated.text,
              optionA: generated.option_a,
              optionB: generated.option_b,
              optionC: generated.option_c,
              optionD: generated.option_d,
              correctAnswer: generated.correct_answer,
              payload: null,
              status: "pending" as const,
              topic: generated.topic,
              difficulty: generated.difficulty,
              validationStatus: validationReason !== null ? ("needs_review" as const) : null,
              validationReason
            })
            .where(eq(questions.id, id))
            .returning()
        )

        const updatedRow = updatedRows[0]
        if (!updatedRow) {
          return yield* Effect.fail(
            new ApiDatabaseError({ error: "Question disappeared", code: "DATABASE_ERROR" })
          )
        }

        yield* runDb(
          db.update(exams).set({ updatedAt: new Date() }).where(eq(exams.id, question.examId))
        )

        return rowToQuestion(updatedRow)
      }))
    .handle("setQuestionImage", ({ path, payload }) => setQuestionImageEffect(path.id, payload))
    .handle("uploadQuestionImage", ({ path, payload }) => uploadQuestionImageEffect(path.id, payload))
    .handle("removeQuestionImage", ({ path }) => removeQuestionImageEffect(path.id)))
