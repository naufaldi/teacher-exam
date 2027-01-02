import { ExamSubjectSchema, GradeSchema } from "@teacher-exam/shared"
import { Effect, Schema } from "effect"
import { sourceMaterial } from "./dataset"
import { type EvalError, evalError, readJson } from "./errors"
import { type Complete, type Criterion, judgeRubric, type Labels, LabelsSchema, RUBRIC } from "./judge"
import { EvalQuestionSchema } from "./scorers"

export const LabelledSampleSchema = Schema.Struct({
  version: Schema.Literal(1),
  labelSource: Schema.Literal("human", "synthetic"),
  labelledBy: Schema.String,
  items: Schema.Array(Schema.Struct({
    id: Schema.NonEmptyString,
    subject: ExamSubjectSchema,
    grade: GradeSchema,
    topics: Schema.NonEmptyArray(Schema.NonEmptyString),
    material: Schema.optional(Schema.String),
    question: EvalQuestionSchema,
    labels: LabelsSchema,
    judge: Schema.optional(LabelsSchema)
  }))
})
export type LabelledSample = typeof LabelledSampleSchema.Type
type Item = LabelledSample["items"][number]

export interface Agreement {
  readonly n: number
  readonly agreement: number
  readonly kappa: number | null
}

export const loadSample = (
  path: string | URL = new URL("./calibration/human-labels.json", import.meta.url)
): Effect.Effect<LabelledSample, EvalError> => readJson(path, LabelledSampleSchema)

/** Raw agreement and Cohen's kappa for paired pass/fail labels; kappa is null when chance agreement is 1. */
export function agreement(pairs: ReadonlyArray<readonly [boolean, boolean]>): Agreement {
  const n = pairs.length
  const observed = pairs.filter(([a, b]) => a === b).length / n
  const pa = pairs.filter(([a]) => a).length / n
  const pb = pairs.filter(([, b]) => b).length / n
  const chance = pa * pb + (1 - pa) * (1 - pb)
  return { n, agreement: observed, kappa: chance === 1 ? null : (observed - chance) / (1 - chance) }
}

const judgeItems = (items: ReadonlyArray<Item>, complete: Complete) =>
  Effect.gen(function*() {
    const groups = new Map<string, Array<Item>>()
    for (const item of items) {
      const key = JSON.stringify([item.subject, item.grade, item.topics, item.material])
      groups.set(key, [...(groups.get(key) ?? []), item])
    }
    const judged = new Map<Item, Labels>()
    for (const group of groups.values()) {
      const first = group[0]
      if (first === undefined) continue
      const context = { ...first, material: first.material ?? sourceMaterial(first) }
      const { verdicts } = yield* judgeRubric(
        complete,
        context,
        group.map((item, i) => ({ ...item.question, number: i + 1 }))
      )
      group.forEach((item, i) => {
        const verdict = verdicts[i]
        if (verdict !== undefined) judged.set(item, verdict)
      })
    }
    return judged
  })

/** Compares judge verdicts with labelled items, using a live judge or the `judge` labels stored in the sample. */
export const calibrate = (sample: LabelledSample, complete?: Complete) =>
  Effect.gen(function*() {
    if (sample.items.length === 0) {
      return yield* evalError("The labelled sample is empty. Judge agreement with human labels is still pending.")
    }
    const live = complete === undefined ? undefined : yield* judgeItems(sample.items, complete)
    const pairs: Array<{ item: Item; judge: Labels }> = []
    for (const item of sample.items) {
      const judge = live?.get(item) ?? item.judge
      if (judge === undefined) return yield* evalError(`Item ${item.id} has no stored judge labels; run with --live`)
      pairs.push({ item, judge })
    }
    const criteria = Object.fromEntries(
      RUBRIC.map((k) => [k, agreement(pairs.map(({ item, judge }) => [item.labels[k], judge[k]] as const))])
    ) as Record<Criterion, Agreement>
    const disagreements = pairs.flatMap(({ item, judge }) =>
      RUBRIC.filter((k) => item.labels[k] !== judge[k]).map((criterion) => ({
        id: item.id,
        criterion,
        label: item.labels[criterion],
        judge: judge[criterion]
      }))
    )
    return { labelSource: sample.labelSource, labelledBy: sample.labelledBy, criteria, disagreements }
  })
