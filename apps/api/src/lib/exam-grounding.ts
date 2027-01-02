import type { SqlClient } from "@effect/sql/SqlClient"
import type { exams } from "@teacher-exam/db"
import { Effect, Either } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import type { CurriculumReadError, CurriculumService } from "../api/services/curriculum-service"
import type { DbClient } from "../api/services/db"
import { logAiEvent } from "./ai-log"
import { annotateRetrieval } from "./ai-tracing"
import { requireOwnedPdfUpload } from "./pdf-upload-service"
import type { GroundingMode } from "./prompt-blocks"
import { resolveRetrievalContext } from "./retrieval/retrieval-service"
import { TEACHER_PDF_SECTION } from "./source-page"

type GroundedExam = Pick<
  typeof exams.$inferSelect,
  "userId" | "subject" | "grade" | "topics" | "sourceMode" | "pdfUploadId" | "freeTopic"
>

export interface ExamGrounding {
  mode: GroundingMode
  material: string
}

function usablePdf(exam: GroundedExam) {
  return Effect.gen(function*() {
    if (exam.sourceMode !== "pdf_guru" && exam.sourceMode !== "combine") return undefined
    const id = exam.pdfUploadId
    return id && Either.isRight(yield* Effect.either(requireOwnedPdfUpload(exam.userId, id))) ? id : undefined
  })
}

function fallback(exam: GroundedExam): void {
  if (exam.sourceMode === "pdf_guru" || exam.sourceMode === "combine") {
    logAiEvent("ai.grounding.fallback", "warn", { sourceMode: exam.sourceMode })
  }
}

/**
 * Rebuilds the source material of a stored exam with the retrieval used for generation. `focus` narrows
 * PDF excerpts to one topic. Without a usable PDF, `combine` falls back to the corpus and `pdf_guru` to
 * the topic alone.
 */
export function resolveExamGrounding(
  exam: GroundedExam,
  options: { focus?: string | undefined; questionCount?: number | undefined } = {}
): Effect.Effect<ExamGrounding, ApiDatabaseError | CurriculumReadError, DbClient | SqlClient | CurriculumService> {
  return Effect.gen(function*() {
    const topics = exam.topics ?? []
    const topic = exam.freeTopic?.trim() || topics.join(", ")
    const focus = options.focus?.trim() || undefined
    const pdfUploadId = yield* usablePdf(exam)
    const request = {
      userId: exam.userId,
      subject: exam.subject ?? "",
      grade: exam.grade,
      pdfUploadId,
      questionCount: options.questionCount
    }

    if (!exam.subject) {
      if (pdfUploadId !== undefined) {
        const found = yield* resolveRetrievalContext({
          ...request,
          sourceMode: "pdf_guru",
          topics: focus !== undefined ? [focus] : topics,
          freeTopic: focus !== undefined ? undefined : exam.freeTopic ?? undefined
        }).pipe(Effect.catchTag("InsufficientMateriError", () => Effect.succeed(undefined)))
        if (found !== undefined) return { mode: "pdf_guru", material: found.curriculumText }
      }
      fallback(exam)
      yield* annotateRetrieval({ status: "low_relevance", chunks: 0, steps: "topic-only" })
      return { mode: "topic", material: topic }
    }

    const found = yield* resolveRetrievalContext({
      ...request,
      sourceMode: pdfUploadId !== undefined ? "combine" : "default",
      topics,
      pdfTopics: focus !== undefined ? [focus] : undefined
    }).pipe(Effect.catchTag("InsufficientMateriError", (error) => Effect.die(error)))
    if (found.curriculumText.includes(TEACHER_PDF_SECTION)) return { mode: "combine", material: found.curriculumText }
    fallback(exam)
    return { mode: "default", material: found.curriculumText }
  })
}
