import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { FIXTURE_BASELINE, FixturesSchema, runOffline } from "../cli"
import { loadDataset } from "../dataset"
import { readJson } from "../errors"
import { aggregate, ReportSchema } from "../report"
import { DETERMINISTIC_METRICS } from "../scorers"

const run = Effect.runSync(runOffline)
const scores = (id: string) => run.cases.find((c) => c.id === id)?.scores

describe("offline fixtures", () => {
  it("cover every dataset case", () => {
    const dataset = Effect.runSync(loadDataset())
    const fixtures = Effect.runSync(readJson(new URL("../fixtures/outputs.json", import.meta.url), FixturesSchema))
    expect(Object.keys(fixtures.outputs).sort()).toEqual(dataset.cases.map((c) => c.id).sort())
    expect(run.cases.filter((c) => c.error !== undefined)).toEqual([])
  })

  it("exercise every deterministic scorer", () => {
    const metrics = aggregate(run.cases)
    for (const m of DETERMINISTIC_METRICS) {
      expect(metrics[m], m).toBeGreaterThan(0)
      expect(metrics[m], m).toBeLessThan(1)
    }
  })

  it("surface the planted defects", () => {
    expect(scores("ipas-5-sts")?.["validOutput"]).toBe(0.9)
    expect(scores("bindo-5-tka")?.["typeMix"]).toBe(0.9)
    expect(scores("bindo-2-latihan")?.["difficultyMix"]).toBe(0)
    expect(scores("pancasila-5-sts")?.["topicCoverage"]).toBe(0.5)
    expect(scores("ipas-4-sas")?.["uniqueness"]).toBe(0.9)
    expect(scores("bing-3-formatif")?.["answerBalance"]).toBe(0)
    expect(scores("mtk-6-sas")?.["latexValidity"]).toBe(0.9)
    expect(scores("mtk-4-formatif")?.["diagramValidity"]).toBe(0.5)
  })

  it("match the stored fixture baseline, which is labelled as synthetic", () => {
    const baseline = Effect.runSync(readJson(FIXTURE_BASELINE, ReportSchema))
    expect(baseline.source).toBe("offline-fixture")
    expect(baseline.note).toContain("OFFLINE FIXTURE BASELINE")
    expect(baseline.note).toContain("--record-baseline")
    expect(baseline.usage.calls).toBe(0)
    expect(aggregate(run.cases)).toEqual(baseline.metrics)
  })
})
