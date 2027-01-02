import { Match } from "effect"
import type { Question } from "./schemas/entities.js"
import type { ExamType, QuestionType } from "./schemas/primitives.js"

export type Composition = { mcqSingle: number; mcqMulti: number; trueFalse: number }

const ONLY_SINGLE: Composition = { mcqSingle: 20, mcqMulti: 0, trueFalse: 0 }
const MIXED: Composition = { mcqSingle: 15, mcqMulti: 5, trueFalse: 5 }

/** Uppercase label printed on the exam sheet header (kop). */
export const EXAM_TYPE_KOP_LABELS: Record<ExamType, string> = {
  latihan: "LATIHAN SOAL",
  formatif: "ULANGAN HARIAN",
  sts: "PENILAIAN TENGAH SEMESTER",
  sas: "PENILAIAN AKHIR SEMESTER",
  tka: "TKA"
}

/** Default number of questions per exam type. */
export const DEFAULT_TOTAL_SOAL: Record<ExamType, number> = { latihan: 20, formatif: 20, sts: 25, sas: 25, tka: 25 }

/** Default question-type mix per exam type, summing to `DEFAULT_TOTAL_SOAL`. */
export const DEFAULT_COMPOSITION: Record<ExamType, Composition> = {
  latihan: ONLY_SINGLE,
  formatif: ONLY_SINGLE,
  sts: { mcqSingle: 18, mcqMulti: 4, trueFalse: 3 },
  sas: MIXED,
  tka: MIXED
}

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  mcq_single: "Pilihan ganda",
  mcq_multi: "Pilihan ganda kompleks",
  true_false: "Benar/Salah"
}

export const TOTAL_POINTS = 100

/** Header label for a stored exam type, falling back to the raw value. */
export function kopLabelFor(examType: string): string {
  return EXAM_TYPE_KOP_LABELS[examType as ExamType] ?? examType.toUpperCase()
}

/** Scales a composition to a new total; true/false absorbs the rounding remainder. */
export function rescaleComposition(base: Composition, oldTotal: number, newTotal: number): Composition {
  const mcqSingle = Math.round((base.mcqSingle / oldTotal) * newTotal)
  const mcqMulti = Math.round((base.mcqMulti / oldTotal) * newTotal)
  return { mcqSingle, mcqMulti, trueFalse: Math.max(0, newTotal - mcqSingle - mcqMulti) }
}

/** Answer key of one question as printed on the sheet. */
export function questionCorrectLabel(q: Question): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (mcq) => mcq.correct.toUpperCase()),
    Match.tag("mcq_multi", (mcq) => mcq.correct.map((letter) => letter.toUpperCase()).join(", ")),
    Match.tag("true_false", (tf) => tf.statements.map((statement) => (statement.answer ? "B" : "S")).join(", ")),
    Match.exhaustive
  )
}

/** Points per correct answer. */
export function pointsPerQuestion(count: number): string {
  if (count <= 0) return "0"
  return TOTAL_POINTS % count === 0 ? String(TOTAL_POINTS / count) : `${TOTAL_POINTS}/${count}`
}

/** Total points printed under the answer key. */
export function totalPoints(count: number): number {
  return count > 0 ? TOTAL_POINTS : 0
}
