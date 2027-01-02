import { type exams, questions } from "@teacher-exam/db"
import type { ExamGenerateConfig, Grade, SourceMode } from "@teacher-exam/shared"
import { brandPdfUploadId, GradeSchema, normalizeExamType, resolveExamSubjectLabel } from "@teacher-exam/shared"
import { eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { runDb } from "../api/lib/db-effect"
import { DbClient } from "../api/services/db"
import { requireOwnedExam } from "./exams-query"

type ExamRow = typeof exams.$inferSelect

const isGrade = Schema.is(GradeSchema)

function countQuestions(types: ReadonlyArray<string>): Pick<ExamGenerateConfig, "totalSoal" | "composition"> {
  if (types.length < 5 || types.length > 50) return {}
  const mcqMulti = types.filter((type) => type === "mcq_multi").length
  const trueFalse = types.filter((type) => type === "true_false").length
  return {
    totalSoal: types.length,
    composition: { mcqSingle: types.length - mcqMulti - trueFalse, mcqMulti, trueFalse }
  }
}

function sourceFields(row: ExamRow, topics: ReadonlyArray<string>) {
  const sourceMode: SourceMode = row.subject === null && row.subjectLabel ? "pdf_guru" : row.sourceMode
  const pdf = sourceMode !== "default" && row.pdfUploadId ? { pdfUploadId: brandPdfUploadId(row.pdfUploadId) } : {}
  if (sourceMode === "pdf_guru") {
    const freeTopic = (row.freeTopic?.trim() || topics.join(", ")).slice(0, 500)
    return {
      sourceMode,
      subjectLabel: resolveExamSubjectLabel(row),
      ...(freeTopic ? { freeTopic } : {}),
      ...pdf
    }
  }
  return { sourceMode, ...(row.subject ? { subject: row.subject } : {}), ...pdf }
}

/** Reads the Generate settings of an exam the signed-in user owns. */
export function fetchExamGenerateConfig(examId: string) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const row = yield* requireOwnedExam(examId, `Exam ${examId} not found`)
    const questionRows = yield* runDb(
      db.select({ type: questions.type }).from(questions).where(eq(questions.examId, row.id))
    )
    const topics = row.topics.filter((topic) => topic.trim() !== "")
    const grade: Grade = isGrade(row.grade) ? row.grade : 1
    const config: ExamGenerateConfig = {
      title: row.title,
      ...sourceFields(row, topics),
      grade,
      difficulty: row.difficulty,
      topics,
      reviewMode: row.reviewMode,
      examType: normalizeExamType(row.examType),
      ...(row.classContext ? { classContext: row.classContext.slice(0, 4000) } : {}),
      ...countQuestions(questionRows.map((question) => question.type))
    }
    return config
  })
}
