import type { QuestionDifficulty, QuestionType } from "@teacher-exam/shared"
import type { Composition } from "./exam-type-profile"

/** What the teacher asked for on one sheet. */
export interface SheetSpec {
  composition: Composition
  difficultyDist: Record<QuestionDifficulty, number>
  topics: ReadonlyArray<string>
}

/** One planned question slot. */
export interface PlannedSlot {
  number: number
  type: QuestionType
  difficulty: QuestionDifficulty
  topic: string
}

const MAX_PART_SIZE = 10

/** Requested count per question type. */
export function typeCounts(composition: Composition): Record<QuestionType, number> {
  return { mcq_single: composition.mcqSingle, mcq_multi: composition.mcqMulti, true_false: composition.trueFalse }
}

/** Assigns type, difficulty and topic to every slot; types stay grouped and difficulties are spread. */
export function planGeneration(spec: SheetSpec): Array<PlannedSlot> {
  const types = Object.entries(typeCounts(spec.composition))
    .flatMap(([type, count]) => Array.from({ length: count }, () => type as QuestionType))
  const difficulties = Object.entries(spec.difficultyDist)
    .flatMap(([difficulty, count]) =>
      Array.from({ length: count }, (_, i) => ({ difficulty: difficulty as QuestionDifficulty, at: (i + 0.5) / count }))
    )
    .sort((a, b) => a.at - b.at)
  return types.map((type, i) => ({
    number: i + 1,
    type,
    difficulty: difficulties[i]?.difficulty ?? "sedang",
    topic: spec.topics[i % spec.topics.length] ?? ""
  }))
}

/** Splits a plan into balanced parts of 5–10 slots when parallel generation applies. */
export function splitGenerationPlan(
  plan: ReadonlyArray<PlannedSlot>,
  options: { enabled: boolean; pdfAttached: boolean }
): Array<Array<PlannedSlot>> {
  if (!options.enabled || options.pdfAttached || plan.length <= MAX_PART_SIZE) return [[...plan]]
  const partCount = Math.ceil(plan.length / MAX_PART_SIZE)
  return Array.from(
    { length: partCount },
    (_, i) => plan.slice(Math.round((i * plan.length) / partCount), Math.round(((i + 1) * plan.length) / partCount))
  )
}
