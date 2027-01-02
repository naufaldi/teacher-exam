import type { SqlClient } from "@effect/sql/SqlClient"
import { exams, questions } from "@teacher-exam/db"
import { formatExamTitle, normalizeExamType, resolveExamSubjectLabel } from "@teacher-exam/shared"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { batches, writeBatch } from "../api/lib/write-batch"
import { DbClient } from "../api/services/db"
import { withoutSnapshot } from "./question-snapshot"

type ExamRow = typeof exams.$inferSelect
type QuestionRow = typeof questions.$inferSelect

export const COPIED_EXAM_FIELDS = [
  "subject",
  "subjectLabel",
  "grade",
  "difficulty",
  "topics",
  "reviewMode",
  "schoolName",
  "academicYear",
  "semester",
  "examType",
  "examDate",
  "durationMinutes",
  "instructions",
  "classContext",
  "discussionMd",
  "discussionStale"
] as const satisfies ReadonlyArray<keyof ExamRow>

type CopiedField = (typeof COPIED_EXAM_FIELDS)[number]

export type CloneExamOptions = {
  readonly ownerId: string
  readonly copy: ReadonlyArray<CopiedField>
  readonly overrides: Partial<Pick<ExamRow, CopiedField | "title">>
  readonly questionStatus: QuestionRow["status"] | "keep"
}

/** Writes a draft copy of `source` and its questions atomically, and returns the new exam id. */
export function cloneExam(
  source: ExamRow,
  sourceQuestions: ReadonlyArray<QuestionRow>,
  options: CloneExamOptions
): Effect.Effect<string, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const id = crypto.randomUUID()
    const now = new Date()
    const copied = Object.fromEntries(options.copy.map((field) => [field, source[field]])) as Partial<ExamRow>
    const { freeTopic, pdfUploadId, sourceMode } = source
    const origin = options.ownerId === source.userId ? { sourceMode, pdfUploadId, freeTopic } : {}
    const fields = { grade: source.grade, difficulty: source.difficulty, ...origin, ...copied, ...options.overrides }
    const topics = fields.topics ?? []
    const title = options.overrides.title ?? formatExamTitle({
      subjectLabel: resolveExamSubjectLabel({
        subject: fields.subject ?? null,
        subjectLabel: fields.subjectLabel ?? null
      }),
      grade: fields.grade,
      examType: normalizeExamType(fields.examType),
      examDate: fields.examDate ?? null,
      topics
    })
    const rows = sourceQuestions.map((q) => ({
      id: crypto.randomUUID(),
      examId: id,
      number: q.number,
      text: q.text,
      type: q.type,
      optionA: q.optionA,
      optionB: q.optionB,
      optionC: q.optionC,
      optionD: q.optionD,
      correctAnswer: q.correctAnswer,
      payload: withoutSnapshot(q.payload),
      topic: q.topic,
      difficulty: q.difficulty,
      status: options.questionStatus === "keep" ? q.status : options.questionStatus,
      validationStatus: q.validationStatus,
      validationReason: q.validationReason,
      createdAt: now
    }))

    yield* writeBatch([
      db.insert(exams).values({
        ...fields,
        id,
        userId: options.ownerId,
        title,
        topics,
        status: "draft",
        createdAt: now,
        updatedAt: now
      }),
      ...batches(db, rows, 17).map((batch) => db.insert(questions).values(batch))
    ])
    return id
  })
}
