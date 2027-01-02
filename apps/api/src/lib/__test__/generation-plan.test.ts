import type { ExamType } from "@teacher-exam/shared"
import { expect, it } from "vitest"
import { EXAM_TYPE_PROFILE, resolveComposition, resolveDifficultyDist } from "../exam-type-profile"
import { planGeneration, splitGenerationPlan } from "../generation-plan"

const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)
const tally = (values: Array<string>) =>
  values.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {})

it.each(Object.keys(EXAM_TYPE_PROFILE) as Array<ExamType>)("scales %s defaults to any total", (type) => {
  const { composition, defaultTotalSoal, difficultyDist } = EXAM_TYPE_PROFILE[type]
  expect(sum(difficultyDist)).toBe(defaultTotalSoal)
  expect(resolveDifficultyDist(type, "campuran", defaultTotalSoal)).toEqual(difficultyDist)
  expect(resolveComposition(type, defaultTotalSoal)).toEqual(composition)
  for (const total of [5, 7, 30, 50]) {
    expect(sum(resolveComposition(type, total))).toBe(total)
    for (const level of ["campuran", "mudah", "sedang", "sulit"] as const) {
      const dist = resolveDifficultyDist(type, level, total)
      expect(sum(dist)).toBe(total)
      expect(Object.values(dist).every((n) => Number.isInteger(n) && n >= 0)).toBe(true)
    }
  }
})

it("scales proportionally and validates overrides", () => {
  expect(resolveDifficultyDist("tka", "campuran", 40)).toEqual({ mudah: 6, sedang: 18, sulit: 16 })
  expect(resolveDifficultyDist("formatif", "sulit", 20)).toEqual({ mudah: 1, sedang: 3, sulit: 16 })
  const override = { mcqSingle: 10, mcqMulti: 10, trueFalse: 5 }
  expect(resolveComposition("sas", 25, override)).toEqual(override)
  expect(() => resolveComposition("sas", 20, override)).toThrow(/20/)
})

const spec = {
  composition: { mcqSingle: 24, mcqMulti: 8, trueFalse: 8 },
  difficultyDist: { mudah: 10, sedang: 20, sulit: 10 },
  topics: ["Bab 1: Energi", "Bab 2: Gaya", "Bab 3: Cahaya", "Bab 4: Bunyi"]
}

it("assigns the requested mix to consecutive slots", () => {
  const plan = planGeneration(spec)
  expect(plan.map((slot) => slot.number)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1))
  expect(tally(plan.map((slot) => slot.type))).toEqual({ mcq_single: 24, mcq_multi: 8, true_false: 8 })
  expect(tally(plan.map((slot) => slot.difficulty))).toEqual(spec.difficultyDist)
  expect(Object.values(tally(plan.map((slot) => slot.topic)))).toEqual([10, 10, 10, 10])
})

it("splits into parts of 5 to 10 only when parallel generation applies", () => {
  const on = { enabled: true, pdfAttached: false }
  for (const total of [11, 12, 20, 25, 33, 40, 50]) {
    const plan = planGeneration({ ...spec, composition: { mcqSingle: total, mcqMulti: 0, trueFalse: 0 } })
    const parts = splitGenerationPlan(plan, on)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((part) => part.length >= 5 && part.length <= 10)).toBe(true)
    expect(parts.flat()).toEqual(plan)
  }
  const plan = planGeneration(spec)
  expect(splitGenerationPlan(plan, { ...on, enabled: false })).toEqual([plan])
  expect(splitGenerationPlan(plan, { ...on, pdfAttached: true })).toEqual([plan])
  expect(splitGenerationPlan(plan.slice(0, 10), on)).toHaveLength(1)
})
