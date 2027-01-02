import { Effect } from "effect"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { promptVersion } from "../../src/lib/ai-provenance"
import { main } from "../cli"
import { mcq } from "./helpers"

const env = { AI_PROVIDER: "openai", OPENAI_API_KEY: "test-key", OPENAI_BASE_URL: "https://provider.test/v1" }
let out: string
let requests: number

const fakeFetch = (async (_url: string, init: RequestInit) => {
  requests++
  const body = JSON.parse(String(init.body))
  const system: string = body.input[0].content
  const user: string = body.input[1].content
  const numbers = [...user.matchAll(/"number": ?(\d+)/g)].map((m) => Number(m[1]))
  const text = JSON.stringify(
    system.includes("grounding")
      ? {
        verdicts: numbers.map((number) => ({
          number,
          grounding: true,
          gradeFit: true,
          distractors: true,
          clarity: true
        }))
      }
      : { answers: [] }
  )
  return Response.json({
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
    usage: { input_tokens: 100, output_tokens: 50 }
  })
}) as unknown as typeof fetch

const deps = {
  fetch: fakeFetch,
  generator: () => () =>
    Effect.promise(async () => {
      await globalThis.fetch("https://provider.test/v1/responses", {
        method: "POST",
        body: JSON.stringify({ model: "gpt-6-luna", input: [{ content: "" }, { content: "" }] })
      })
      return { questions: [mcq(1)] }
    }),
  log: () => {}
}

const run = (args: Array<string>, e: NodeJS.ProcessEnv = env) => main([...args, "--out", out], e, deps)
const reports = () => readdirSync(out).filter((f) => f.endsWith(".json"))
const readReport = () => JSON.parse(readFileSync(join(out, reports()[0] ?? ""), "utf8"))
const live = ["live", "--confirm-spend", "--limit", "1", "--max-cost-usd", "1"]

beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), "evals-"))
  requests = 0
})
afterEach(() => vi.restoreAllMocks())

describe("eval cli", () => {
  it.each([
    [["live", "--limit", "1", "--max-cost-usd", "1"], /--confirm-spend/],
    [["live", "--confirm-spend", "--limit", "1"], /--max-cost-usd/],
    [["live", "--confirm-spend", "--max-cost-usd", "1"], /--limit/],
    [["live", "--confirm-spend", "--limit", "0", "--max-cost-usd", "1"], /--limit/],
    [[...live, "--judge-model", "unpriced"], /--price unpriced=/],
    [[...live, "--answer-key-check", "sometimes"], /--answer-key-check/],
    [[...live, "--total-soal", "99"], /--total-soal/],
    [[...live, "--answer-key-check", "always"], /--price unpriced=/]
  ])("refuses %j before any call", async (args, message) => {
    await expect(run(args, { ...env, AI_DISCUSSION_MODEL: "unpriced" })).rejects.toThrow(message)
    expect(requests).toBe(0)
  })

  it("refuses to run live in CI", async () => {
    await expect(run(live, { ...env, CI: "true" })).rejects.toThrow(/CI/)
  })

  it("writes a live report compared with the baseline", async () => {
    const original = globalThis.fetch
    await run(live)
    expect(globalThis.fetch).toBe(original)
    const report = readReport()
    expect(report).toMatchObject({ source: "live", model: "gpt-6-luna", promptVersion: promptVersion() })
    expect(report.calls.map((c: { stage: string }) => c.stage)).toEqual(["generate", "blind-check", "rubric"])
    expect(report.comparison.sharedCases).toBe(1)
    expect(readdirSync(out).some((f) => f.endsWith(".md"))).toBe(true)
  })

  it("passes generation options through and notes them in the report", async () => {
    const seen: Array<unknown> = []
    const generator = (options: unknown) => {
      seen.push(options)
      return (c: { totalSoal: number }) => {
        seen.push(c)
        return deps.generator()()
      }
    }
    await main(
      [...live, "--answer-key-check", "sampled", "--replace", "--total-soal", "20", "--out", out],
      { ...env, AI_PARALLEL_GENERATION: "1" },
      { ...deps, generator }
    )
    expect(seen[0]).toMatchObject({ answerKeyCheck: "sampled", replace: true })
    expect(seen[1]).toMatchObject({ totalSoal: 20 })
    expect(readReport().note).toMatch(/answer-key check: sampled.*replacement.*20 questions.*parallel/)
  })

  it("exits with an error when every case failed", async () => {
    const broken = { ...deps, generator: () => () => Effect.succeed({ questions: [], error: "boom" }) }
    await expect(main([...live, "--out", out], env, broken)).rejects.toThrow(/Every case failed/)
    expect(readReport().cases[0].error).toBe("boom")
  })

  it("records a baseline only from a complete run", async () => {
    const target = join(out, "baseline.json")
    await expect(run([...live, "--record-baseline", target])).rejects.toThrow(/all cases/)
    await run(["live", "--confirm-spend", "--limit", "all", "--max-cost-usd", "1", "--record-baseline", target])
    const saved = JSON.parse(readFileSync(target, "utf8"))
    expect(saved.source).toBe("live")
    expect(saved.comparison).toBeUndefined()
  })

  it("writes an offline fixture report without calling a model", async () => {
    await run(["offline"])
    expect(requests).toBe(0)
    expect(readReport()).toMatchObject({ source: "offline-fixture", usage: { calls: 0, costUsd: 0 } })
  })

  it("reports calibration as pending while no human labels exist", async () => {
    const sample = join(out, "empty.json")
    writeFileSync(sample, JSON.stringify({ version: 1, labelSource: "human", labelledBy: "", items: [] }))
    await expect(run(["calibrate", "--sample", sample])).rejects.toThrow(/pending/)
  })

  it("runs live calibration under the same guards", async () => {
    const sample = join(mkdtempSync(join(tmpdir(), "evals-sample-")), "s.json")
    const labels = { grounding: true, gradeFit: true, distractors: true, clarity: false }
    writeFileSync(
      sample,
      JSON.stringify({
        version: 1,
        labelSource: "synthetic",
        labelledBy: "test",
        items: [{
          id: "x",
          subject: "ipas",
          grade: 5,
          topics: ["Bab 3: Harmoni dalam Ekosistem"],
          question: mcq(1),
          labels
        }]
      })
    )
    await expect(run(["calibrate", "--sample", sample, "--live"])).rejects.toThrow(/--confirm-spend/)
    await run(["calibrate", "--sample", sample, "--live", "--confirm-spend", "--max-cost-usd", "1"])
    expect(readReport()).toMatchObject({ labelSource: "synthetic", judgeModel: "gpt-6-luna" })
    expect(readReport().criteria.clarity.agreement).toBe(0)
  })
})
