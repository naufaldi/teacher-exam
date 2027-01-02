import {
  type ExamWithQuestions,
  formatExamDateLabel,
  type PublicExamWithQuestions,
  type Question,
  resolveHeaderKop,
  type SchoolKop
} from "@teacher-exam/shared"

export type ExportExam = ExamWithQuestions | PublicExamWithQuestions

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
