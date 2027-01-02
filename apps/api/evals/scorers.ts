import {
  AnswerLetterSchema,
  checkFigureAnswer,
  FigureSpecSchema,
  MultiAnswerSchema,
  QualityFindingCodeSchema,
  type Question
} from "@teacher-exam/shared"
import { Either, Match, Schema } from "effect"
import { resolveComposition, resolveDifficultyDist } from "../src/lib/exam-type-profile"
import { validateLatexText } from "../src/lib/latex-validator"
import { checkSheetQuality, qualityScores, type SheetFindings } from "../src/lib/question-quality-checks"
import type { EvalCase } from "./dataset"

const common = {
  number: Schema.Int,
  text: Schema.NonEmptyString,
  topic: Schema.NullOr(Schema.String),
  difficulty: Schema.NullOr(Schema.String),
  figure: Schema.optional(Schema.Unknown),
  validationReason: Schema.optional(Schema.String),
  findings: Schema.optional(Schema.Array(QualityFindingCodeSchema))
}
const OptionsSchema = Schema.Struct({ a: Schema.String, b: Schema.String, c: Schema.String, d: Schema.String })

export const EvalQuestionSchema = Schema.Union(
  Schema.TaggedStruct("mcq_single", { ...common, options: OptionsSchema, correct: AnswerLetterSchema }),
  Schema.TaggedStruct("mcq_multi", { ...common, options: OptionsSchema, correct: MultiAnswerSchema }),
  Schema.TaggedStruct("true_false", {
    ...common,
    statements: Schema.Array(Schema.Struct({ text: Schema.String, answer: Schema.Boolean }))
  })
)
export type EvalQuestion = typeof EvalQuestionSchema.Type

export const DETERMINISTIC_METRICS = [
  "validOutput",
  "typeMix",
  "difficultyMix",
  "topicCoverage",
  "uniqueness",
  "answerBalance",
  "latexValidity",
  "diagramValidity",
  "qualityChecks"
] as const
export type DeterministicMetric = (typeof DETERMINISTIC_METRICS)[number]
export type Scores<K extends string = string> = { readonly [P in K]: number | null }

const DUPLICATE_THRESHOLD = 0.8
const STRIPPED_DIAGRAM = /FigureSpec|diagram/i

/** Keeps the scored fields of generated questions and drops salvage placeholders. */
export function toEvalQuestions(questions: ReadonlyArray<Question>): Array<EvalQuestion> {
  return questions.filter((q) => q.generationFailed !== true).map((q) => {
    const base = {
      number: q.number,
      text: q.text,
      topic: q.topic,
      difficulty: q.difficulty,
      ...(q.figure != null ? { figure: q.figure } : {}),
      ...(q.validationReason !== null ? { validationReason: q.validationReason } : {}),
      findings: [...new Set(q.qualityFindings?.map((f) => f.code))]
    }
    return Match.value(q).pipe(
      Match.tag("mcq_single", (x): EvalQuestion => ({ ...base, _tag: x._tag, options: x.options, correct: x.correct })),
      Match.tag("mcq_multi", (x): EvalQuestion => ({ ...base, _tag: x._tag, options: x.options, correct: x.correct })),
      Match.tag("true_false", (x): EvalQuestion => ({ ...base, _tag: x._tag, statements: x.statements })),
      Match.exhaustive
    )
  })
}

const fields = (q: EvalQuestion): Array<string> =>
  Match.value(q).pipe(
    Match.tag("mcq_single", (x) => [x.text, ...Object.values(x.options)]),
    Match.tag("mcq_multi", (x) => [x.text, ...Object.values(x.options)]),
    Match.tag("true_false", (x) => [x.text, ...x.statements.map((s) => s.text)]),
    Match.exhaustive
  )

const ratio = (hits: number, total: number): number | null => total === 0 ? null : hits / total
const share = <T>(items: ReadonlyArray<T>, ok: (item: T) => boolean) => ratio(items.filter(ok).length, items.length)

function mixOverlap(expected: Record<string, number>, actual: ReadonlyArray<string>, total: number): number {
  const matched = Object.entries(expected).reduce(
    (sum, [key, want]) => sum + Math.min(want, actual.filter((a) => a === key).length),
    0
  )
  return matched / total
}

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0)
const babNumber = (topic: string) => /^\s*bab\s+(\d+)\b/i.exec(topic)?.[1]
const titleWords = (topic: string) => words(topic.replace(/^\s*bab\s+\d+\s*:?/i, ""))

function coversTopic(requested: string, actual: string): boolean {
  const bab = babNumber(actual)
  if (bab !== undefined && babNumber(requested) !== undefined) return bab === babNumber(requested)
  const want = titleWords(requested)
  const got = new Set(titleWords(actual))
  return want.length > 0 && want.filter((w) => got.has(w)).length / want.length >= 0.6
}

function jaccard(a: Set<string>, b: Set<string>): number {
  const shared = [...a].filter((w) => b.has(w)).length
  const union = a.size + b.size - shared
  return union === 0 ? 1 : shared / union
}

function uniqueness(questions: ReadonlyArray<EvalQuestion>): number | null {
  const seen: Array<Set<string>> = []
  let duplicates = 0
  for (const q of questions) {
    const content = new Set(words(fields(q).join(" ")))
    if (seen.some((other) => jaccard(content, other) >= DUPLICATE_THRESHOLD)) duplicates++
    else seen.push(content)
  }
  return ratio(questions.length - duplicates, questions.length)
}

function answerBalance(questions: ReadonlyArray<EvalQuestion>): number | null {
  const keys = questions.flatMap((q) => q._tag === "mcq_single" ? [q.correct] : [])
  const n = keys.length
  if (n < 4) return null
  const excess = AnswerLetterSchema.literals
    .map((letter) => keys.filter((k) => k === letter).length)
    .sort((a, b) => b - a)
    .reduce((sum, count, i) => sum + Math.max(0, count - (Math.floor(n / 4) + (i < n % 4 ? 1 : 0))), 0)
  return 1 - excess / (n - Math.ceil(n / 4))
}

function diagramValid(q: EvalQuestion): boolean {
  if (q.figure == null) return false
  const figure = Schema.decodeUnknownEither(FigureSpecSchema)(q.figure)
  return Either.isRight(figure) && checkFigureAnswer({ ...q, figure: figure.right })._tag === "Match"
}

function asQuestion(q: EvalQuestion): Question {
  const structural = q.findings === undefined && q.validationReason !== undefined
  return {
    ...q,
    id: String(q.number),
    examId: "eval",
    status: "pending",
    validationStatus: structural ? "needs_review" : null,
    validationReason: q.validationReason ?? null,
    createdAt: ""
  } as unknown as Question
}

function sheetFindings(c: EvalCase, questions: ReadonlyArray<EvalQuestion>): SheetFindings {
  if (questions.some((q) => q.findings !== undefined)) {
    return new Map(questions.flatMap((q) =>
      q.findings?.length
        ? [[q.number, q.findings.map((code) => ({ code, message: code }))] as const]
        : []
    ))
  }
  return checkSheetQuality(questions.map((q) => asQuestion(q)), {
    composition: resolveComposition(c.examType, c.totalSoal, c.composition),
    difficultyDist: resolveDifficultyDist(c.examType, c.difficulty, c.totalSoal),
    topics: c.topics,
    chosenDifficulty: c.difficulty
  })
}

const strippedDiagram = (q: EvalQuestion) =>
  q.findings !== undefined ? q.findings.includes("figure_mismatch") : STRIPPED_DIAGRAM.test(q.validationReason ?? "")

/** Scores one generated sheet; every metric is in [0, 1] with 1 best, or null when it does not apply. */
export function scoreCase(c: EvalCase, questions: ReadonlyArray<EvalQuestion>): Scores<DeterministicMetric> {
  const mix = resolveComposition(c.examType, c.totalSoal, c.composition)
  const diagrams = questions.filter((q) => q.figure != null || strippedDiagram(q))
  return {
    validOutput: Math.min(1, questions.length / c.totalSoal),
    typeMix: mixOverlap(
      { mcq_single: mix.mcqSingle, mcq_multi: mix.mcqMulti, true_false: mix.trueFalse },
      questions.map((q) => q._tag),
      c.totalSoal
    ),
    difficultyMix: mixOverlap(
      resolveDifficultyDist(c.examType, c.difficulty, c.totalSoal),
      questions.map((q) => (q.difficulty ?? "").trim().toLowerCase()),
      c.totalSoal
    ),
    topicCoverage: c.topics.length < 2
      ? null
      : share(c.topics, (topic) => questions.some((q) => coversTopic(topic, q.topic ?? ""))),
    uniqueness: uniqueness(questions),
    answerBalance: answerBalance(questions),
    latexValidity: c.subject === "matematika"
      ? share(questions, (q) => fields(q).every((f) => validateLatexText(f)._tag === "valid"))
      : null,
    diagramValidity: share(diagrams, (q) => diagramValid(q)),
    qualityChecks: questions.length === 0
      ? null
      : qualityScores(sheetFindings(c, questions), c.totalSoal)["overall"] ?? null
  }
}
