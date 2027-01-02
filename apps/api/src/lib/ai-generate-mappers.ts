import {
  checkFigureAnswer,
  ExamIdSchema,
  FigureSpecSchema,
  QuestionIdSchema,
  SUBJECT_LABEL
} from "@teacher-exam/shared"
import type { GeneratedQuestion, GenerateExamInput, Question } from "@teacher-exam/shared"
import { Either, Match, Schema } from "effect"
import type { LatexValidationResult } from "./latex-validator"

const PLACEHOLDER_STUB_TEXT = "Soal belum berhasil dibuat — gunakan Regenerate untuk membuat ulang."

export function resolveInputSubjectLabel(input: GenerateExamInput): string {
  const custom = input.subjectLabel?.trim()
  if (custom) return custom
  if (input.subject) return SUBJECT_LABEL[input.subject]
  return "Mata Pelajaran"
}

export function makeFakeQuestionShape(number: number): GeneratedQuestion {
  return {
    _tag: "mcq_single",
    number,
    text: `Soal simulasi ${number}`,
    option_a: "A",
    option_b: "B",
    option_c: "C",
    option_d: "D",
    correct_answer: "a",
    topic: "Simulasi",
    difficulty: "mudah"
  }
}

const options = (q: Exclude<GeneratedQuestion, { _tag: "true_false" }>) => ({
  a: q.option_a,
  b: q.option_b,
  c: q.option_c,
  d: q.option_d
})

const decodeFigure = (raw: unknown) =>
  raw == null ? Either.right(null) : Schema.decodeUnknownEither(FigureSpecSchema)(raw)

/** Converts the wire answer fields of a generated question to the stored shape. */
export function generatedAnswer(q: GeneratedQuestion) {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (x) => ({ _tag: x._tag, options: options(x), correct: x.correct_answer })),
    Match.tag("mcq_multi", (x) => ({ _tag: x._tag, options: options(x), correct: x.correct_answers })),
    Match.tag("true_false", (x) => ({
      _tag: x._tag,
      statements: x.statements.map((s) => ({ text: s.text, answer: s.answer === "B" }))
    })),
    Match.exhaustive
  )
}

export function convertGeneratedToQuestion(
  q: GeneratedQuestion,
  meta: {
    id: string
    examId: string
    number: number
    status: "accepted" | "pending"
    createdAt: Date
  },
  latexResult: LatexValidationResult = { _tag: "valid" }
): Question {
  const decoded = decodeFigure(q.figure)
  const reasons: Array<string> = []
  if (Either.isLeft(decoded)) reasons.push(`FigureSpec validation failed; diagram was removed: ${String(decoded.left)}`)
  if (latexResult._tag === "invalid") reasons.push(`LaTeX validation failed: ${latexResult.reason}`)
  const question: Question = {
    id: Schema.decodeSync(QuestionIdSchema)(meta.id),
    examId: Schema.decodeSync(ExamIdSchema)(meta.examId),
    number: meta.number,
    text: q.text,
    topic: q.topic ?? null,
    difficulty: q.difficulty ?? null,
    status: meta.status,
    validationStatus: null,
    validationReason: null,
    ...(q.cognitive_level !== undefined ? { cognitiveLevel: q.cognitive_level } : {}),
    figure: Either.getOrNull(decoded),
    createdAt: meta.createdAt.toISOString(),
    ...generatedAnswer(q)
  }
  const answerReason = diagramValidationReason(question, "generate")
  if (answerReason !== null) reasons.push(answerReason)
  if (reasons.length === 0) return question
  return { ...question, validationStatus: "needs_review", validationReason: reasons.join("\n"), figure: null }
}

export function diagramValidationReason(question: Question, source: "generate" | "edit"): string | null {
  if (question.figure == null) return null
  return Match.value(checkFigureAnswer(question)).pipe(
    Match.tag("Unchecked", () => source === "generate" ? "Diagram belum menyatakan besaran yang ditanyakan." : null),
    Match.tag("Match", () => null),
    Match.tag("Mismatch", (row) => `Kunci tidak sesuai diagram: diagram ${row.derived}; teks kunci ${row.keyedText}`),
    Match.tag("Unparsed", (row) => `Teks kunci tidak berisi nilai eksak diagram: ${row.text}`),
    Match.tag("Inexact", () => "Diagram tidak menghasilkan bilangan eksak."),
    Match.tag("NotOrderable", () => "Batas diagram tidak terurut."),
    Match.exhaustive
  )
}

export function generatedDiagramNeedsRetry(question: GeneratedQuestion): boolean {
  if (Either.getOrNull(decodeFigure(question.figure)) === null) return false
  const preview = convertGeneratedToQuestion(question, {
    id: "00000000-0000-4000-8000-000000000001",
    examId: "00000000-0000-4000-8000-000000000002",
    number: question.number,
    status: "pending",
    createdAt: new Date(0)
  })
  return preview.figure == null
}

export function makePlaceholderQuestion(
  examId: string,
  number: number,
  createdAt: Date,
  reason: string
): Question {
  return {
    id: Schema.decodeSync(QuestionIdSchema)(crypto.randomUUID()),
    examId: Schema.decodeSync(ExamIdSchema)(examId),
    number,
    text: PLACEHOLDER_STUB_TEXT,
    topic: null,
    difficulty: null,
    status: "pending",
    validationStatus: "needs_review",
    validationReason: reason,
    generationFailed: true,
    _tag: "mcq_single",
    options: { a: "—", b: "—", c: "—", d: "—" },
    correct: "a",
    createdAt: createdAt.toISOString()
  }
}
