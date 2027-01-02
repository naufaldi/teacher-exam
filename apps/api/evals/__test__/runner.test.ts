import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import type { Dataset } from "../dataset"
import { decode, evalError } from "../errors"
import type { Generate } from "../generate"
import type { Complete } from "../judge"
import { buildReport, compareReports, renderMarkdown, ReportSchema } from "../report"
import { runEval } from "../runner"
import { makeMeter, makePricing } from "../usage"
import { evalCase, mcq } from "./helpers"

const dataset: Dataset = {
  version: "v1",
  cases: [evalCase({ id: "one" }), evalCase({ id: "two" }), evalCase({ id: "three" })]
}
const sheet = [mcq(1, "a"), mcq(2, "b"), mcq(3, "c"), mcq(4, "d")]
const pricing = Effect.runSync(makePricing(["gpt-6-luna"], {}))

const setup = (limitUsd = 10) => {
  const meter = makeMeter({ pricing, limitUsd, fallbackModel: "gpt-6-luna" })
  const f = meter.wrap(
    (async () => Response.json({ usage: { input_tokens: 0, output_tokens: 1_000_000 } })) as typeof fetch
  )
  const spend = Effect.promise(() =>
    f("https://x.test/v1/responses", { method: "POST", body: JSON.stringify({ model: "gpt-6-luna" }) })
  )
  const generate: Generate = () => Effect.as(spend, { questions: sheet })
  const prompts: Array<string> = []
  const judge: Complete = ({ system, user }) =>
    Effect.sync(() => {
      prompts.push(user)
      return JSON.stringify(
        system.includes("grounding")
          ? {
            verdicts: sheet.map((q) => ({
              number: q.number,
              grounding: true,
              gradeFit: q.number !== 1,
              distractors: true,
              clarity: true
            }))
          }
          : { answers: [{ number: 1, answer: "a" }, { number: 2, answer: "b" }, { number: 3, answer: "a" }] }
      )
    })
  return { meter, generate, judge, prompts, spend }
}

describe("runEval", () => {
  it("records repairs, the key check and replacements", async () => {
    const { judge, meter, spend } = setup()
    const generate: Generate = (c) =>
      Effect.as(
        spend,
        c.id === "one"
          ? {
            questions: [mcq(1, "a", { findings: ["answer_key_mismatch"] }), ...sheet.slice(1)],
            repairRounds: 2,
            answerKeyChecked: true,
            replacement: mcq(1, "c", { text: "Soal pengganti yang baru", findings: [] })
          }
          : { questions: sheet, repairRounds: 0, replacementError: "nope" }
      )
    const run = await Effect.runPromise(runEval({ dataset, limit: 2, generate, judge, meter }))
    expect(run.cases[0]).toMatchObject({
      repairRounds: 2,
      replacement: { text: "Soal pengganti yang baru" },
      scores: { keyCheckPass: 0.75, replacementValid: 1 }
    })
    expect(run.cases[1]).toMatchObject({
      error: "replace: nope",
      scores: { keyCheckPass: null, replacementValid: 0 }
    })
    expect(
      renderMarkdown(buildReport({ source: "live", note: "", model: "m", judgeModel: "j", promptVersion: "p" }, run))
    )
      .toContain("Repair rounds: 2")
  })

  it("runs up to the case limit with deterministic and judged scores", async () => {
    const { generate, judge, meter, prompts } = setup()
    const run = await Effect.runPromise(runEval({ dataset, limit: 2, generate, judge, meter }))
    expect(run.cases.map((c) => c.id)).toEqual(["one", "two"])
    expect(run.stopReason).toBeNull()
    expect(run.cases[0]?.scores).toMatchObject({ validOutput: 1, answerAgreement: 0.5, gradeFit: 0.75 })
    expect(run.cases[0]?.disagreements).toHaveLength(2)
    expect(run.cases[0]?.usage.costUsd).toBeCloseTo(0.5)
    expect(prompts[0]).toContain("Harmoni dalam Ekosistem")
    expect(prompts[0]).not.toContain("(none)")
  })

  it("stops at the cost limit and keeps finished cases", async () => {
    const { generate, meter } = setup(0.5)
    const run = await Effect.runPromise(runEval({ dataset, limit: 3, generate, meter }))
    expect(run.cases).toHaveLength(1)
    expect(run.stopReason).toMatch(/cost limit/)
  })

  it("drops a case cut short by the cost limit but keeps its spend", async () => {
    const { generate, meter } = setup(0.5)
    const judge: Complete = () => Effect.fail(evalError("blocked"))
    const run = await Effect.runPromise(runEval({ dataset, limit: 3, generate, judge, meter }))
    expect(run.cases).toHaveLength(0)
    expect(run.calls).toHaveLength(1)
  })

  it("stops when a successful generation was not metered", async () => {
    const { meter } = setup()
    const generate: Generate = () => Effect.succeed({ questions: sheet })
    const run = await Effect.runPromise(runEval({ dataset, limit: 3, generate, meter }))
    expect(run.stopReason).toMatch(/no metered/)
  })

  it("scores cases offline without a meter or judge", async () => {
    const generate: Generate = () => Effect.succeed({ questions: sheet })
    const run = await Effect.runPromise(runEval({ dataset, limit: 3, generate }))
    expect(run.cases).toHaveLength(3)
    expect(run.cases[0]?.scores["answerAgreement"]).toBeNull()
  })

  it("records generation and judge errors without stopping", async () => {
    const { generate, meter } = setup()
    const flaky: Generate = (c) => c.id === "one" ? Effect.succeed({ questions: [], error: "boom" }) : generate(c)
    const judge: Complete = () => Effect.fail(evalError("judge down"))
    const run = await Effect.runPromise(runEval({ dataset, limit: 2, generate: flaky, judge, meter }))
    expect(run.cases[0]).toMatchObject({ error: "boom", scores: { validOutput: 0, answerAgreement: null } })
    expect(run.cases[1]?.error).toContain("judge down")
    expect(run.cases[1]?.scores["validOutput"]).toBe(1)
  })
})

describe("report", () => {
  const meta = { source: "live" as const, note: "", model: "gpt-6-luna", judgeModel: "judge-x", promptVersion: "abc" }
  const report = async (limit: number) => {
    const { generate, judge, meter } = setup()
    return buildReport(meta, await Effect.runPromise(runEval({ dataset, limit, generate, judge, meter })))
  }

  it("aggregates scores and usage in a decodable report", async () => {
    const r = await report(2)
    expect(Effect.runSync(decode(ReportSchema, JSON.parse(JSON.stringify(r)), "report"))).toEqual(r)
    expect(r.metrics["answerAgreement"]).toBe(0.5)
    expect(r.metrics["latexValidity"]).toBeNull()
    expect(r.usage).toMatchObject({ calls: 2, outputTokens: 2_000_000, costUsd: 1 })
  })

  it("compares only the cases both runs share", async () => {
    const base = await report(3)
    const skewed = {
      ...base,
      promptVersion: "old",
      cases: base.cases.map((c, i) => ({ ...c, scores: { ...c.scores, validOutput: i === 0 ? 0.5 : 0 } }))
    }
    const cmp = compareReports(await report(1), skewed)
    expect(cmp.sharedCases).toBe(1)
    expect(cmp.deltas["validOutput"]).toBe(0.5)
    expect(cmp.deltas["latexValidity"]).toBeNull()
    expect(cmp.warnings.join(" ")).toMatch(/prompt version/i)
  })

  it("warns when comparing with fixture data or another dataset", async () => {
    const r = await report(1)
    const cmp = compareReports(r, { ...r, source: "offline-fixture", datasetVersion: "v0" })
    expect(cmp.warnings.join(" ")).toMatch(/fixture/)
    expect(cmp.warnings.join(" ")).toMatch(/dataset/)
  })

  it("renders model, prompt version, metrics, usage and comparison", async () => {
    const r = await report(1)
    const md = renderMarkdown({ ...r, comparison: compareReports(r, r) })
    for (const text of ["gpt-6-luna", "judge-x", "abc", "answerAgreement", "1000000", "$0.5000", "Baseline"]) {
      expect(md).toContain(text)
    }
  })
})
