import {
  type ExamWithQuestions,
  formatExamDateLabel,
  type PublicExamWithQuestions,
  type Question,
  resolveHeaderKop,
  type SchoolKop
} from "@teacher-exam/shared"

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

/** School header for the sheet. */
export function examKop(exam: ExportExam): SchoolKop {
  return resolveHeaderKop({
    schoolName: exam.schoolName,
    kop: Object.hasOwn(exam, "kop") ? Reflect.get(exam, "kop") : undefined
  })
}

/** Splits questions into the two columns of the lembar jawaban. */
export function answerColumns(questions: ReadonlyArray<Question>): [Array<Question>, Array<Question>] {
  const half = Math.ceil(questions.length / 2)
  return [questions.slice(0, half), questions.slice(half)]
}
