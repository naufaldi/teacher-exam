import { describe, expect, it } from "vitest"
import { planGeneration, splitGenerationPlan } from "../generation-plan"

const spec = {
  composition: { mcqSingle: 24, mcqMulti: 8, trueFalse: 8 },
  difficultyDist: { mudah: 10, sedang: 20, sulit: 10 },
  topics: ["Bab 1: Energi", "Bab 2: Gaya", "Bab 3: Cahaya", "Bab 4: Bunyi"]
}
const count = <T, K extends keyof T>(items: ReadonlyArray<T>, key: K, value: T[K]) =>
  items.filter((item) => item[key] === value).length

describe("generation plan", () => {
  it("assigns the requested mix to consecutive slots", () => {
    const plan = planGeneration(spec)
    expect(plan.map((slot) => slot.number)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1))
    expect(count(plan, "type", "mcq_single")).toBe(24)
    expect(count(plan, "type", "mcq_multi")).toBe(8)
    expect(count(plan, "type", "true_false")).toBe(8)
    expect(count(plan, "difficulty", "mudah")).toBe(10)
    expect(count(plan, "difficulty", "sedang")).toBe(20)
    expect(count(plan, "difficulty", "sulit")).toBe(10)
    for (const topic of spec.topics) expect(count(plan, "topic", topic)).toBe(10)
  })

  it.each([11, 12, 20, 25, 33, 40, 50])("splits %i slots into parts of 5 to 10", (total) => {
    const plan = planGeneration({
      composition: { mcqSingle: total, mcqMulti: 0, trueFalse: 0 },
      difficultyDist: { mudah: total, sedang: 0, sulit: 0 },
      topics: ["Energi"]
    })
    const parts = splitGenerationPlan(plan, { enabled: true, pdfAttached: false })
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(part.length).toBeGreaterThanOrEqual(5)
      expect(part.length).toBeLessThanOrEqual(10)
    }
    expect(parts.flat()).toEqual(plan)
  })

  it("keeps one part when disabled, small or a PDF is attached", () => {
    const plan = planGeneration(spec)
    expect(splitGenerationPlan(plan, { enabled: false, pdfAttached: false })).toEqual([plan])
    expect(splitGenerationPlan(plan, { enabled: true, pdfAttached: true })).toEqual([plan])
    expect(splitGenerationPlan(plan.slice(0, 10), { enabled: true, pdfAttached: false })).toHaveLength(1)
  })
})
