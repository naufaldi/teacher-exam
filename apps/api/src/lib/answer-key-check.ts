import type { AnswerKeyCheckMode, Question } from "@teacher-exam/shared"
import { Effect, Either, Match, Schema } from "effect"
import type { AiService } from "../services/AiService"
import { logAiEvent } from "./ai-log"
import { traceEvaluator } from "./ai-tracing"
import { stripCodeFence } from "./normalize-ai-output"
import type { SheetFindings } from "./question-quality-checks"
import { parseAiJsonArray } from "./repair-ai-json"

const SAMPLE_SHARE = 0.25
const MIN_SAMPLE = 3
const MAX_MATERIAL_CHARS = 12_000

const SolvedAnswerSchema = Schema.Struct({
  number: Schema.Int,
  answer: Schema.Union(Schema.String, Schema.Array(Schema.String))
})

/** Picks the questions to verify: none, an evenly spread quarter, or all. */
export function selectForAnswerKeyCheck(questions: ReadonlyArray<Question>, mode: AnswerKeyCheckMode): Array<Question> {
  const live = questions.filter((q) => q.generationFailed !== true)
  if (mode === "off") return []
  if (mode === "always") return live
  const size = Math.min(live.length, Math.max(MIN_SAMPLE, Math.ceil(live.length * SAMPLE_SHARE)))
  return Array.from({ length: size }, (_, i) => live[Math.floor((i * live.length) / size)]!)
}

function blindQuestion(question: Question) {
  const base = {
    number: question.number,
    type: question._tag,
    text: question.text,
    ...(question.figure != null ? { figure: question.figure } : {})
  }
  return question._tag === "true_false"
    ? { ...base, statements: question.statements.map((s) => s.text) }
    : { ...base, options: question.options }
}

function expectedKey(question: Question): string {
  return Match.value(question).pipe(
    Match.tag("mcq_single", (q) => q.correct.toUpperCase()),
    Match.tag("mcq_multi", (q) => [...q.correct].sort().join(", ").toUpperCase()),
    Match.tag("true_false", (q) => q.statements.map((s) => s.answer ? "B" : "S").join(", ")),
    Match.exhaustive
  )
}

function solvedKey(question: Question, answer: string | ReadonlyArray<string>): string | null {
  const parts = (typeof answer === "string" ? answer.split(/[\s,]+/) : answer)
    .map((part) => part.trim().toUpperCase())
    .filter((part) => part !== "")
  if (question._tag === "true_false") {
    return parts.length === question.statements.length && parts.every((p) => p === "B" || p === "S")
      ? parts.join(", ")
      : null
  }
  const valid = parts.every((p) => /^[ABCD]$/.test(p)) &&
    (question._tag === "mcq_single" ? parts.length === 1 : parts.length >= 1)
  return valid ? [...parts].sort().join(", ") : null
}

/** Prompt asking a model to solve questions without seeing their keys. */
export function answerKeyPrompt(
  exam: { subject: string; grade: number; material: string },
  selected: ReadonlyArray<Question>
) {
  return {
    system: [
      `Kamu pemeriksa soal ${exam.subject} SD kelas ${exam.grade}. Kerjakan setiap soal secara mandiri.`,
      "Jawab HANYA dengan JSON { \"answers\": [ { \"number\": 1, \"answer\": ... } ] }.",
      "mcq_single: satu huruf \"a\"-\"d\". mcq_multi: array huruf. true_false: array \"B\" atau \"S\" sesuai urutan pernyataan.",
      ...(exam.material.trim() !== "" ? ["Materi acuan:", exam.material.slice(0, MAX_MATERIAL_CHARS)] : [])
    ].join("\n"),
    user: JSON.stringify(selected.map((q) => blindQuestion(q)))
  }
}

/**
 * Solves questions without their keys and flags disagreements; a failed check flags nothing.
 * `onChecked` runs once at least one answer was solved.
 */
export function checkAnswerKeys(
  aiService: AiService,
  exam: { subject: string; grade: number; material: string },
  questions: ReadonlyArray<Question>,
  mode: AnswerKeyCheckMode,
  onChecked?: () => void
): Effect.Effect<SheetFindings> {
  return Effect.gen(function*() {
    const findings: SheetFindings = new Map()
    const selected = selectForAnswerKeyCheck(questions, mode)
    if (selected.length === 0) return findings

    const result = yield* Effect.either(traceEvaluator(
      "answer_key_check",
      { mode, checked: selected.length },
      (annotate) =>
        Effect.gen(function*() {
          const raw = yield* aiService.generateRaw({
            ...answerKeyPrompt(exam, selected),
            plainText: true,
            operation: "validation"
          })
          const answers = yield* Effect.try(() => parseAiJsonArray(stripCodeFence(raw), "answers"))
          const byNumber = new Map(selected.map((q) => [q.number, q]))
          let solvedCount = 0
          for (const item of answers) {
            const decoded = Schema.decodeUnknownEither(SolvedAnswerSchema)(item)
            if (Either.isLeft(decoded)) continue
            const question = byNumber.get(decoded.right.number)
            const solved = question !== undefined ? solvedKey(question, decoded.right.answer) : null
            if (question === undefined || solved === null) continue
            solvedCount += 1
            const expected = expectedKey(question)
            if (solved !== expected) {
              findings.set(question.number, [{
                code: "answer_key_mismatch",
                message:
                  `Pemeriksaan ulang menjawab ${solved}, sedangkan kunci soal ${expected}. Periksa kembali kuncinya.`
              }])
            }
          }
          annotate({ solved: solvedCount, mismatches: findings.size })
          return solvedCount
        })
    ))
    if (Either.isLeft(result)) {
      logAiEvent("ai.answer_key_check", "warn", { mode, checked: 0, failed: true })
      return findings
    }
    if (result.right > 0) onChecked?.()
    logAiEvent("ai.answer_key_check", "info", { mode, checked: selected.length, mismatches: findings.size })
    return findings
  })
}
