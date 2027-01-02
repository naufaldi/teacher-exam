import type { ExamSubject } from "@teacher-exam/shared"

export function isMatematikaSubjectLabel(label: string | undefined): boolean {
  return (label?.trim().toLowerCase() ?? "") === "matematika"
}

/** Whether prompts and the wire schema offer diagram figures for this subject. */
export function supportsFigures(subject: ExamSubject | undefined, label: string): boolean {
  return subject === "matematika" || isMatematikaSubjectLabel(label)
}
