import type { Question } from "@teacher-exam/shared"
import { needsCurriculumReview } from "../components/review/curriculum-validation-badge.js"
import type { QuestionStatus } from "./review-config.js"

function hasQualityFindings(q: Question): boolean {
  return (q.qualityFindings?.length ?? 0) > 0
}

/** True when at least one question carries a curriculum verdict, ignoring verdicts from quality findings. */
export function hasCurriculumValidation(questions: ReadonlyArray<Question>): boolean {
  return questions.some((q) =>
    q.validationStatus !== null && q.validationStatus !== undefined && !hasQualityFindings(q)
  )
}

/** True when a quality-flagged question still waits for the teacher's approval. */
export function isQualityPending(q: Question, status: QuestionStatus | undefined): boolean {
  return hasQualityFindings(q) && q.generationFailed !== true && status !== "accepted"
}

/** Status a question takes in fast mode. */
export function fastModeStatus(q: Question): QuestionStatus {
  return q.generationFailed === true || isQualityPending(q, q.status) ? "pending" : "accepted"
}

/** Number of quality-flagged questions not yet accepted. */
export function countQualityPending(
  questions: ReadonlyArray<Question>,
  questionStatuses: Record<string, QuestionStatus>
): number {
  return questions.filter((q) => isQualityPending(q, questionStatuses[q.id])).length
}

/** Header summary for fast mode. */
export function fastModeSummary(total: number, pending: number): string {
  return pending === 0
    ? `${total} soal auto-diterima`
    : `${total - pending} dari ${total} soal diterima · ${pending} menunggu persetujuan`
}

/** Number of questions flagged as needing curriculum review. */
export function countReviewFlagged(questions: ReadonlyArray<Question>): number {
  return questions.filter((q) => needsCurriculumReview(q.validationStatus)).length
}

/** Questions to render, optionally narrowed to curriculum-flagged ones. */
export function selectVisibleQuestions(
  questions: ReadonlyArray<Question>,
  reviewOnlyFilter: boolean
): ReadonlyArray<Question> {
  return reviewOnlyFilter
    ? questions.filter((q) => needsCurriculumReview(q.validationStatus))
    : questions
}

/** Number of questions the AI failed to generate (placeholders). */
export function countGenerationFailed(questions: ReadonlyArray<Question>): number {
  return questions.filter((q) => q.generationFailed === true).length
}

/** Number of questions the teacher has accepted. */
export function countAccepted(questionStatuses: Record<string, QuestionStatus>): number {
  return Object.values(questionStatuses).filter((s) => s === "accepted").length
}
