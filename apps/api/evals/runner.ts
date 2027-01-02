import { Effect, Either, Schema } from "effect"
import { type Dataset, sourceMaterial } from "./dataset"
import type { Generate } from "./generate"
import {
  blindCheck,
  type Complete,
  type Disagreement,
  DisagreementSchema,
  judgeRubric,
  RUBRIC,
  type Verdict,
  VerdictSchema
} from "./judge"
import { DETERMINISTIC_METRICS, EvalQuestionSchema, scoreCase } from "./scorers"
import { type Call, type Meter, summarizeUsage, UsageSummarySchema } from "./usage"

export const METRICS = [
  ...DETERMINISTIC_METRICS,
  "keyCheckPass",
  "replacementValid",
  "answerAgreement",
  ...RUBRIC
] as const
export const ScoresSchema = Schema.Record({ key: Schema.String, value: Schema.NullOr(Schema.Number) })

export const CaseResultSchema = Schema.Struct({
  id: Schema.String,
  scores: ScoresSchema,
  error: Schema.optional(Schema.String),
  questions: Schema.Array(EvalQuestionSchema),
  repairRounds: Schema.optional(Schema.Int),
  replacement: Schema.optional(EvalQuestionSchema),
  disagreements: Schema.Array(DisagreementSchema),
  verdicts: Schema.Array(VerdictSchema),
  usage: UsageSummarySchema
})
export type CaseResult = typeof CaseResultSchema.Type

export interface EvalRun {
  readonly datasetVersion: string
  readonly plannedCases: number
  readonly stopReason: string | null
  readonly cases: ReadonlyArray<CaseResult>
  readonly calls: ReadonlyArray<Call>
}

export interface RunOptions {
  readonly dataset: Dataset
  readonly limit: number
  readonly generate: Generate
  readonly judge?: Complete
  readonly meter?: Meter
  readonly onCase?: (result: CaseResult) => void
}

/** Generates and scores cases one at a time until the case limit or the meter's stop condition. */
export const runEval = ({ dataset, generate, judge, limit, meter, onCase }: RunOptions): Effect.Effect<EvalRun> =>
  Effect.gen(function*() {
    const planned = dataset.cases.slice(0, limit)
    const results: Array<CaseResult> = []
    const calls = () => meter?.calls ?? []
    const stopped = () => (meter?.stopReason() ?? null) !== null

    for (const c of planned) {
      if (stopped()) break
      const start = calls().length
      meter?.stage(c.id, "generate")
      const { answerKeyChecked, error, questions, repairRounds, replacement, replacementError } = yield* generate(c)
      if (error !== undefined && stopped()) break
      if (meter !== undefined && error === undefined && calls().length === start) {
        meter.stop("Generation succeeded with no metered model calls, so cost cannot be tracked")
        break
      }

      const errors = error === undefined ? [] : [error]
      const scores: Record<string, number | null> = {
        ...Object.fromEntries(METRICS.map((m) => [m, null])),
        ...scoreCase(c, questions)
      }
      if (answerKeyChecked === true && questions.length > 0) {
        const mismatched = questions.filter((q) => q.findings?.includes("answer_key_mismatch")).length
        scores["keyCheckPass"] = 1 - mismatched / questions.length
      }
      if (replacement !== undefined) scores["replacementValid"] = (replacement.findings?.length ?? 0) === 0 ? 1 : 0
      if (replacementError !== undefined) {
        if (stopped()) break
        scores["replacementValid"] = 0
        errors.push(`replace: ${replacementError}`)
      }
      let disagreements: ReadonlyArray<Disagreement> = []
      let verdicts: ReadonlyArray<Verdict> = []

      if (judge !== undefined && questions.length > 0) {
        const context = { subject: c.subject, grade: c.grade, topics: c.topics, material: sourceMaterial(c) }
        if (stopped()) break
        meter?.stage(c.id, "blind-check")
        const blind = yield* Effect.either(blindCheck(judge, context, questions))
        if (Either.isRight(blind)) {
          scores["answerAgreement"] = blind.right.score
          disagreements = blind.right.disagreements
        } else errors.push(`blind-check: ${blind.left.message}`)
        if (stopped()) break
        meter?.stage(c.id, "rubric")
        const rubric = yield* Effect.either(judgeRubric(judge, context, questions))
        if (Either.isRight(rubric)) {
          Object.assign(scores, rubric.right.scores)
          verdicts = rubric.right.verdicts
        } else if (stopped()) break
        else errors.push(`rubric: ${rubric.left.message}`)
      }

      const result: CaseResult = {
        id: c.id,
        scores,
        ...(errors.length > 0 ? { error: errors.join("; ") } : {}),
        questions,
        ...(repairRounds !== undefined ? { repairRounds } : {}),
        ...(replacement !== undefined ? { replacement } : {}),
        disagreements,
        verdicts,
        usage: summarizeUsage(calls().slice(start))
      }
      results.push(result)
      onCase?.(result)
    }

    return {
      datasetVersion: dataset.version,
      plannedCases: planned.length,
      stopReason: meter?.stopReason() ?? null,
      cases: results,
      calls: [...calls()]
    }
  })
