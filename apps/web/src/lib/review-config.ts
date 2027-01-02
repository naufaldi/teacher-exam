import type { Question, QuestionType, RegenerateDirection } from "@teacher-exam/shared"

export type QuestionStatus = "pending" | "accepted" | "rejected"

export const STATUS_BORDER: Record<QuestionStatus, string> = {
  accepted: "border-l-success-solid opacity-75",
  rejected: "border-l-danger-solid",
  pending: "border-l-border-default"
}

/** Academic year options centred on the current year (±5 years). */
export const ACADEMIC_YEARS = Array.from({ length: 11 }, (_, i) => {
  const start = new Date().getFullYear() - 5 + i
  return `${start}/${start + 1}`
})

export const REGENERATE_HINT_MAX = 1000

export const REGENERATE_DIRECTIONS: ReadonlyArray<{ value: RegenerateDirection; label: string }> = [
  { value: "easier", label: "Lebih mudah" },
  { value: "harder", label: "Lebih sulit" },
  { value: "simpler", label: "Bahasa lebih sederhana" },
  { value: "new_context", label: "Konteks lain" },
  { value: "wrong_key", label: "Kunci salah" }
]

export const QUESTION_TYPE_OPTIONS: ReadonlyArray<{ value: QuestionType; label: string }> = [
  { value: "mcq_single", label: "Pilihan ganda" },
  { value: "mcq_multi", label: "Pilihan ganda kompleks" },
  { value: "true_false", label: "Benar/Salah" }
]

/** True when replacing the question would drop its figure or image. */
export function hasQuestionVisual(q: Question): boolean {
  return q.figure != null || q.image != null
}
