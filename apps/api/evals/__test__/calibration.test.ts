import { Effect, Either } from "effect"
import { describe, expect, it } from "vitest"
import { agreement, calibrate, LabelledSampleSchema, loadSample } from "../calibration"
import { decode } from "../errors"
import { mcq } from "./helpers"

const labels = (grounding: boolean) => ({ grounding, gradeFit: true, distractors: true, clarity: true })
const item = (id: string, grounding: boolean, judged?: boolean) => ({
  id,
  subject: "ipas",
  grade: 5,
  topics: ["Bab 3: Harmoni dalam Ekosistem"],
  question: mcq(1),
  labels: labels(grounding),
  ...(judged === undefined ? {} : { judge: labels(judged) })
})
const sample = (items: Array<unknown>, labelSource = "synthetic") =>
  Effect.runSync(decode(LabelledSampleSchema, { version: 1, labelSource, labelledBy: "test", items }, "sample"))

describe("agreement", () => {
  it("computes raw agreement and Cohen's kappa", () => {
    const result = agreement([[true, true], [true, false], [false, false], [false, false]])
    expect(result).toEqual({ n: 4, agreement: 0.75, kappa: 0.5 })
  })

  it("leaves kappa undefined when both raters use one category", () => {
    expect(agreement([[true, true], [true, true]])).toEqual({ n: 2, agreement: 1, kappa: null })
  })
})

describe("calibrate", () => {
  it("compares stored judge labels offline", async () => {
    const result = await Effect.runPromise(calibrate(sample([item("a", true, true), item("b", false, true)])))
    expect(result.labelSource).toBe("synthetic")
    expect(result.criteria["grounding"]).toMatchObject({ n: 2, agreement: 0.5 })
    expect(result.disagreements).toEqual([{ id: "b", criterion: "grounding", label: false, judge: true }])
  })

  it("asks the judge when a live client is given", async () => {
    const prompts: Array<string> = []
    const complete = (p: { user: string }) =>
      Effect.sync(() => {
        prompts.push(p.user)
        const numbers = [...p.user.matchAll(/"number": (\d+)/g)].map((m) => Number(m[1]))
        return JSON.stringify({ verdicts: numbers.map((number) => ({ number, ...labels(true) })) })
      })
    const result = await Effect.runPromise(calibrate(sample([item("a", true), item("b", false)]), complete))
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).not.toContain("labels")
    expect(result.criteria["grounding"]?.agreement).toBe(0.5)
  })

  it("refuses an empty sample and missing offline judge labels", async () => {
    expect(Either.isLeft(await Effect.runPromise(Effect.either(calibrate(sample([])))))).toBe(true)
    expect(Either.isLeft(await Effect.runPromise(Effect.either(calibrate(sample([item("a", true)])))))).toBe(true)
  })

  it("ships a valid sample file for human labels", () => {
    const stored = Effect.runSync(loadSample())
    expect(stored.labelSource).toBe("human")
  })
})
