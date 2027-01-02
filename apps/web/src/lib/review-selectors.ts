import type { Question, ValidationStatus } from "@teacher-exam/shared"
import type { QuestionStatus } from "./review-config.js"

/** True when a curriculum verdict asks the teacher to look again. */
export function needsCurriculumReview(status: ValidationStatus | null | undefined): boolean {
  return status === "needs_review" || status === "invalid"
}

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

/** Status a question starts with in the given review mode. */
export function seedStatus(q: Question, mode: "fast" | "slow"): QuestionStatus {
  return mode === "fast" ? fastModeStatus(q) : q.status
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
