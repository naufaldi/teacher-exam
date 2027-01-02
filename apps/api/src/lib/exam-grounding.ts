import type { SqlClient } from "@effect/sql/SqlClient"
import type { exams } from "@teacher-exam/db"
import { Effect, Either } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { type CurriculumReadError, CurriculumService } from "../api/services/curriculum-service"
import type { DbClient } from "../api/services/db"
import { selectChosenBabText } from "../curriculum/bab-index.js"
import { logAiEvent } from "./ai-log"
import { requireOwnedPdfUpload } from "./pdf-upload-service"
import type { GroundingMode } from "./prompt-blocks"
import { agenticSearch } from "./retrieval/agentic-search"
import { appendTeacherPdfMaterial } from "./retrieval/retrieval-service"

type GroundedExam = Pick<
  typeof exams.$inferSelect,
  "userId" | "subject" | "grade" | "topics" | "sourceMode" | "pdfUploadId" | "freeTopic"
>

export interface ExamGrounding {
  mode: GroundingMode
  material: string
}

function teacherPdfExcerpts(exam: GroundedExam, query: string) {
  return Effect.gen(function*() {
    if (exam.sourceMode !== "pdf_guru" && exam.sourceMode !== "combine") return ""
    const id = exam.pdfUploadId
    if (id && Either.isRight(yield* Effect.either(requireOwnedPdfUpload(exam.userId, id)))) {
      const { material } = yield* agenticSearch({
        query,
        docIds: [id],
        source: "teacher_pdf",
        ownerUserId: exam.userId
      })
      if (material.trim() !== "") return material
    }
    logAiEvent("ai.grounding.fallback", "warn", { sourceMode: exam.sourceMode })
    return ""
  })
}

/**
 * Rebuilds the source material of a stored exam. Without a usable PDF, `combine` falls back to the
 * corpus and `pdf_guru` to the topic alone.
 */
export function resolveExamGrounding(
  exam: GroundedExam,
  focus?: string
): Effect.Effect<ExamGrounding, ApiDatabaseError | CurriculumReadError, DbClient | SqlClient | CurriculumService> {
  return Effect.gen(function*() {
    const topics = exam.topics ?? []
    const topic = exam.freeTopic?.trim() || topics.join(", ")
    const excerpts = yield* teacherPdfExcerpts(exam, focus?.trim() || topic)
    if (!exam.subject) {
      return excerpts !== "" ? { mode: "pdf_guru", material: excerpts } : { mode: "topic", material: topic }
    }
    const curriculum = yield* CurriculumService
    const corpus = selectChosenBabText(yield* curriculum.getText(exam.subject, exam.grade), topics)
    return excerpts !== ""
      ? { mode: "combine", material: appendTeacherPdfMaterial(corpus, excerpts) }
      : { mode: "default", material: corpus }
  })
}
