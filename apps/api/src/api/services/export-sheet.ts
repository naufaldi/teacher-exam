import { type ExamWithQuestions, formatExamDateLabel, type PublicExamWithQuestions } from "@teacher-exam/shared"

export type ExportExam = ExamWithQuestions | PublicExamWithQuestions

export const TOTAL_POINTS = 100

/** Points per correct answer, formatted like the Preview answer key. */
export function pointsPerQuestion(count: number): string {
  if (count <= 0) return "0"
  return TOTAL_POINTS % count === 0 ? String(TOTAL_POINTS / count) : `${TOTAL_POINTS}/${count}`
}

/** Total points printed under the answer key. */
export function totalPoints(count: number): number {
  return count > 0 ? TOTAL_POINTS : 0
}

/** Exam date for the sheet header, or a blank line to fill in. */
export function examDateLabel(exam: ExportExam): string {
  const stored = exam.examDate?.trim() ?? ""
  return stored.length > 0 ? formatExamDateLabel(stored) : "......................"
}

/** Non-empty instruction lines. */
export function instructionLines(exam: ExportExam): Array<string> {
  return (exam.instructions ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "")
}
