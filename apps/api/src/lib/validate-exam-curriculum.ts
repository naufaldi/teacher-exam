import type { SqlClient } from "@effect/sql/SqlClient"
import { exams, questions } from "@teacher-exam/db"
import { resolveExamSubjectLabel } from "@teacher-exam/shared"
import type { ExamWithQuestions } from "@teacher-exam/shared"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { writeBatch } from "../api/lib/write-batch"
import type { CurriculumReadError, CurriculumService } from "../api/services/curriculum-service"
import { DbClient } from "../api/services/db"
import type { AiService } from "../services/AiService"
import { validateQuestionBatch } from "../services/ValidatorService"
import { logAiEvent } from "./ai-log"
import { resolveExamGrounding } from "./exam-grounding"
import { fetchExamWithQuestions } from "./exams-query"
import { rowToQuestion } from "./question-mapper"

export function validateExamCurriculum(
  examId: string,
  userId: string,
  aiService: AiService
): Effect.Effect<
  ExamWithQuestions | null,
  ApiDatabaseError | CurriculumReadError,
  DbClient | SqlClient | CurriculumService
> {
  return Effect.gen(function*() {
    const t0 = Date.now()
    const db = yield* DbClient

    const examRows = yield* runDb(
      db.select().from(exams).where(eq(exams.id, examId)).limit(1)
    )

    const examRow = examRows[0]
    if (!examRow || examRow.userId !== userId) return null

    const questionRows = yield* runDb(
      db.select().from(questions).where(eq(questions.examId, examId)).orderBy(questions.number)
    )

    const dbQuestions = questionRows.map((q) => rowToQuestion(q))
    const questionsForCurriculum = dbQuestions.filter((q) => q.generationFailed !== true)

    if (questionsForCurriculum.length === 0) {
      return yield* fetchExamWithQuestions(examId)
    }

    const grounding = yield* resolveExamGrounding(examRow, { questionCount: questionsForCurriculum.length })

    const validationUpdates = yield* validateQuestionBatch({
      aiService,
      exam: {
        subject: resolveExamSubjectLabel({
          subject: examRow.subject,
          subjectLabel: examRow.subjectLabel
        }),
        grade: examRow.grade,
        examType: examRow.examType ?? "formatif"
      },
      curriculumText: grounding.material,
      sourceMode: grounding.mode,
      questions: questionsForCurriculum
    })

    yield* writeBatch([
      ...validationUpdates.map((update) =>
        db
          .update(questions)
          .set({
            validationStatus: update.validationStatus,
            validationReason: update.validationReason
          })
          .where(eq(questions.id, update.id))
      ),
      db.update(exams).set({ updatedAt: new Date() }).where(eq(exams.id, examId))
    ])

    logAiEvent("api.exams.validate-curriculum", "info", {
      examId,
      questionCount: questionsForCurriculum.length,
      durationMs: Date.now() - t0
    })

    return yield* fetchExamWithQuestions(examId)
  })
}
