import { Effect } from "effect"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeAi, fakeExamReply, fakeQuestion } from "../../src/__test__/fake-exam-ai"
import { AiGenerationError } from "../../src/errors"
import { makeFakeQuestionShape } from "../../src/lib/ai-generate-mappers"
import { promptVersion } from "../../src/lib/ai-provenance"
import { createDefaultAiService, type GenerateInput, type GenerateRawInput } from "../../src/services/AiService"
import { main } from "../cli"
import { type Dataset, loadDataset } from "../dataset"
import { decode, evalError } from "../errors"
import { type Generate, type Generated, makeGenerator } from "../generate"
import type { Complete } from "../judge"
import { buildReport, compareReports, renderMarkdown, ReportSchema } from "../report"
import { runEval, type RunOptions } from "../runner"
import {
  balanced,
  callModel,
  evalCase,
  labelled,
  mcq,
  meter,
  numbersIn,
  openAiBody,
  pass,
  respond,
  run,
  sample,
  usage
} from "./helpers"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const judgeReply = (system: string, user: string, answers: Array<unknown> = []) =>
  JSON.stringify(
    system.includes("grounding")
      ? { verdicts: numbersIn(user).map((number) => ({ number, ...pass, gradeFit: number !== 1 })) }
      : { answers }
  )

describe("runEval and reports", () => {
  const dataset: Dataset = {
    version: "v1",
    cases: [evalCase({ id: "one" }), evalCase({ id: "two" }), evalCase({ id: "three" })]
  }
  const meta = { source: "live" as const, note: "", model: "gpt-6-luna", judgeModel: "judge-x", promptVersion: "abc" }
  const answers = [{ number: 1, answer: "a" }, { number: 2, answer: "b" }, { number: 3, answer: "a" }]

  const setup = (limitUsd = 10, result: (id: string) => Generated = () => ({ questions: balanced })) => {
    const m = meter(limitUsd)
    const f = m.wrap(respond(usage(0, 1_000_000)))
    const prompts: Array<string> = []
    const generate: Generate = (c) => Effect.map(Effect.promise(() => callModel(f)), () => result(c.id))
    const judge: Complete = ({ system, user }) =>
      Effect.sync(() => {
        prompts.push(user)
        return judgeReply(system, user, answers)
      })
    const evaluate = (options: Partial<RunOptions> = {}) =>
      run(runEval({ dataset, limit: 2, generate, judge, meter: m, ...options }))
    return { generate, prompts, evaluate }
  }
  const report = async (limit: number) => buildReport(meta, await setup().evaluate({ limit }))

  it("runs up to the case limit and aggregates scores and usage in a decodable report", async () => {
    const { evaluate, prompts } = setup()
    const result = await evaluate()
    expect(result.cases.map((c) => c.id)).toEqual(["one", "two"])
    expect(result.stopReason).toBeNull()
    expect(result.cases[0]?.scores).toMatchObject({ validOutput: 1, answerAgreement: 0.5, gradeFit: 0.75 })
    expect(result.cases[0]?.disagreements).toHaveLength(2)
    expect(result.cases[0]?.usage.costUsd).toBeCloseTo(0.5)
    expect(prompts[0]).toContain("Harmoni dalam Ekosistem")
    expect(prompts[0]).not.toContain("(none)")

    const r = buildReport(meta, result)
    expect(Effect.runSync(decode(ReportSchema, JSON.parse(JSON.stringify(r)), "report"))).toEqual(r)
    expect(r.metrics).toMatchObject({ answerAgreement: 0.5, latexValidity: null })
    expect(r.usage).toMatchObject({ calls: 2, outputTokens: 2_000_000, costUsd: 1 })
  })

  it("records repairs, the key check and replacements", async () => {
    const replacement = mcq(1, "c", { text: "Soal pengganti yang baru", findings: [] })
    const { evaluate } = setup(10, (id) =>
      id === "one"
        ? {
          questions: [mcq(1, "a", { findings: ["answer_key_mismatch"] }), ...balanced.slice(1)],
          repairRounds: 2,
          answerKeyChecked: true,
          replacement
        }
        : { questions: balanced, repairRounds: 0, replacementError: "nope" })
    const result = await evaluate()
    expect(result.cases).toMatchObject([
      { repairRounds: 2, replacement, scores: { keyCheckPass: 0.75, replacementValid: 1 } },
      { error: "replace: nope", scores: { keyCheckPass: null, replacementValid: 0 } }
    ])
    expect(renderMarkdown(buildReport(meta, result))).toContain("Repair rounds: 2")
  })

  it("stops at the cost limit, dropping a case cut short but keeping its spend", async () => {
    const capped = await setup(0.5).evaluate({ limit: 3, judge: undefined })
    expect(capped.cases).toHaveLength(1)
    expect(capped.stopReason).toMatch(/cost limit/)

    const cut = await setup(0.5).evaluate({ limit: 3, judge: () => Effect.fail(evalError("blocked")) })
    expect(cut.cases).toHaveLength(0)
    expect(cut.calls).toHaveLength(1)
  })

  it("stops on unmetered generation but scores offline without a meter or judge", async () => {
    const generate: Generate = () => Effect.succeed({ questions: balanced })
    expect((await setup().evaluate({ generate })).stopReason).toMatch(/no metered/)
    const offline = await run(runEval({ dataset, limit: 3, generate }))
    expect(offline.cases).toHaveLength(3)
    expect(offline.cases[0]?.scores["answerAgreement"]).toBeNull()
  })

  it("records generation and judge errors without stopping", async () => {
    const { evaluate, generate } = setup()
    const result = await evaluate({
      generate: (c) => c.id === "one" ? Effect.succeed({ questions: [], error: "boom" }) : generate(c),
      judge: () => Effect.fail(evalError("judge down"))
    })
    expect(result.cases).toMatchObject([
      { error: "boom", scores: { validOutput: 0, answerAgreement: null } },
      { error: expect.stringContaining("judge down"), scores: { validOutput: 1 } }
    ])
  })

  it("compares shared cases, warns about mismatches and renders the report", async () => {
    const r = await report(1)
    const base = await report(3)
    const cmp = compareReports(r, {
      ...base,
      promptVersion: "old",
      cases: base.cases.map((c, i) => ({ ...c, scores: { ...c.scores, validOutput: i === 0 ? 0.5 : 0 } }))
    })
    expect(cmp).toMatchObject({ sharedCases: 1, deltas: { validOutput: 0.5, latexValidity: null } })
    expect(cmp.warnings.join(" ")).toMatch(/prompt version/i)
    const other = compareReports(r, { ...r, source: "offline-fixture", datasetVersion: "v0" }).warnings.join(" ")
    expect(other).toMatch(/fixture/)
    expect(other).toMatch(/dataset/)

    const md = renderMarkdown({ ...r, comparison: compareReports(r, r) })
    for (const text of ["gpt-6-luna", "judge-x", "abc", "answerAgreement", "1000000", "$0.5000", "Baseline"]) {
      expect(md).toContain(text)
    }
  })
})

describe("generator", () => {
  const { cases } = Effect.runSync(loadDataset())
  const sheet = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => makeFakeQuestionShape(i + 1)))
  const replying = (reply: (input: GenerateRawInput) => string) =>
    fakeAi({ generateRaw: (input) => Effect.sync(() => reply(input)) })
  const boom = () => Effect.fail(new AiGenerationError({ cause: "boom" }))
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  it("generates every dataset case through the production path", async () => {
    const seen: Array<GenerateRawInput> = []
    const generate = makeGenerator(replying((input) => (seen.push(input), sheet(10))))
    for (const c of cases) {
      const result = await run(generate(c))
      expect(result.error, c.id).toBeUndefined()
      expect(result.questions, c.id).toHaveLength(c.totalSoal)
    }
    expect(seen.some((s) => (s.system + s.user).includes("evaporasi"))).toBe(true)
    const attached = seen.filter((s) => s.pdfBytes !== undefined)
    expect(attached.length).toBeGreaterThanOrEqual(cases.filter((c) => c.pdf?.attachPdf).length)
    expect(attached[0]?.pdfBytes?.subarray(0, 4).toString()).toBe("%PDF")
  }, 30_000)

  it("drops salvage placeholders and reports failures", async () => {
    const partial = await run(makeGenerator(replying(() => sheet(8)))(cases[0]))
    expect(partial.questions.length).toBeGreaterThanOrEqual(8)
    expect(partial.questions.every((q) => q.text.startsWith("Soal simulasi"))).toBe(true)
    const failed = await run(makeGenerator(fakeAi({ generateRaw: boom }))(cases[0]))
    expect(failed).toMatchObject({ questions: [], error: expect.stringContaining("boom") })
  })

  it("counts repair rounds and keeps production findings", async () => {
    let n = 0
    const ai = replying(({ user }) => {
      const reply = fakeExamReply(user, n * 100)
      return JSON.stringify(n++ === 0 ? reply.slice(2).map((q) => ({ ...q, number: q.number - 2 })) : reply)
    })
    const result = await run(makeGenerator(ai)(cases[0]))
    expect(result.repairRounds).toBe(1)
    expect(result.questions).toHaveLength(10)
    expect(result.questions.every((q) => q.findings !== undefined)).toBe(true)
  })

  it("runs the production key check and a guided replacement on request", async () => {
    const stages: Array<string> = []
    const requests: Array<GenerateInput> = []
    const ai = {
      ...replying(({ plainText, user }) =>
        JSON.stringify(plainText ? { answers: [{ number: 1, answer: "d" }] } : fakeExamReply(user))
      ),
      generate: (input: GenerateInput) => {
        requests.push(input)
        return Effect.succeed([fakeQuestion({ nomor: 1, jenis: "mcq_single", kesulitan: "sedang", topik: "x" }, 77)])
      }
    }
    const options = { answerKeyCheck: "always" as const, replace: true, stage: (s: string) => void stages.push(s) }
    const result = await run(makeGenerator(ai, options)(cases[0]))
    expect(result.answerKeyChecked).toBe(true)
    expect(result.questions[0]?.findings).toContain("answer_key_mismatch")
    expect(result.replacement?.text).toContain("77")
    expect(requests[0]?.user).toContain("arahan")
    expect(stages).toEqual(["answer-key-check", "replace"])

    const partial = await run(makeGenerator({ ...ai, generate: boom }, { replace: true })(cases[0]))
    expect(partial.questions).toHaveLength(10)
    expect(partial.replacementError).toContain("boom")
  })

  it("meters failed and fallback calls made by the real AI service", async () => {
    for (const [k, v] of Object.entries({ ...env, AI_MODEL: "gpt-6-luna" })) vi.stubEnv(k, v)
    const m = meter(1)
    const f = vi.fn(async () =>
      Response.json(openAiBody(f.mock.calls.length === 1 ? "not json" : sheet(10), 1000, 100))
    )
    vi.stubGlobal("fetch", m.wrap(f))
    const result = await run(makeGenerator(createDefaultAiService())(cases[0]))
    expect(result.questions).toHaveLength(10)
    expect(m.calls.length).toBeGreaterThanOrEqual(2)
    expect(m.calls).toHaveLength(f.mock.calls.length)
    expect(m.calls.every((c) => c.inputTokens === 1000)).toBe(true)
  })
})

const env = { AI_PROVIDER: "openai", OPENAI_API_KEY: "test-key", OPENAI_BASE_URL: "https://provider.test/v1" }

describe("eval cli", () => {
  let out: string
  let requests: number
  const deps = {
    fetch: (async (_url: string, init: RequestInit) => {
      requests++
      const [system, user] = JSON.parse(String(init.body)).input
      return Response.json(openAiBody(judgeReply(system.content, user.content)))
    }) as unknown as typeof fetch,
    generator: (): Generate => () =>
      Effect.promise(async () => {
        await callModel(globalThis.fetch, "gpt-6-luna", { input: [{ content: "" }, { content: "" }] })
        return { questions: [mcq(1)] }
      }),
    log: () => {}
  }
  const cli = (args: Array<string>, e: NodeJS.ProcessEnv = env, d = deps) => main([...args, "--out", out], e, d)
  const read = (file = readdirSync(out).find((f) => f.endsWith(".json"))!) =>
    JSON.parse(readFileSync(join(out, file), "utf8"))
  const write = (file: string, value: unknown) => {
    const path = join(mkdtempSync(join(tmpdir(), "evals-in-")), file)
    writeFileSync(path, JSON.stringify(value))
    return path
  }
  const live = ["live", "--confirm-spend", "--limit", "1", "--max-cost-usd", "1"]

  beforeEach(() => {
    out = mkdtempSync(join(tmpdir(), "evals-"))
    requests = 0
  })

  it.each([
    [["live", "--limit", "1", "--max-cost-usd", "1"], /--confirm-spend/],
    [["live", "--confirm-spend", "--limit", "1"], /--max-cost-usd/],
    [["live", "--confirm-spend", "--max-cost-usd", "1"], /--limit/],
    [["live", "--confirm-spend", "--limit", "0", "--max-cost-usd", "1"], /--limit/],
    [[...live, "--judge-model", "unpriced"], /--price unpriced=/],
    [[...live, "--answer-key-check", "sometimes"], /--answer-key-check/],
    [[...live, "--total-soal", "99"], /--total-soal/],
    [[...live, "--answer-key-check", "always"], /--price unpriced=/],
    [[...live, "--record-baseline", "b.json"], /all cases/]
  ])("refuses %j before any call", async (args, message) => {
    await expect(cli(args, { ...env, AI_DISCUSSION_MODEL: "unpriced" })).rejects.toThrow(message)
    expect(requests).toBe(0)
  })

  it("refuses live runs in CI and writes offline reports without calling a model", async () => {
    await expect(cli(live, { ...env, CI: "true" })).rejects.toThrow(/CI/)
    await cli(["offline"])
    expect(requests).toBe(0)
    expect(read()).toMatchObject({ source: "offline-fixture", usage: { calls: 0, costUsd: 0 } })
  })

  it("writes a live report with the generation options and a baseline comparison", async () => {
    const original = globalThis.fetch
    const seen: Array<unknown> = []
    const generator = (options: unknown): Generate => (c) => {
      seen.push(options, c)
      return deps.generator()(c)
    }
    await cli([...live, "--answer-key-check", "sampled", "--replace", "--total-soal", "20"], {
      ...env,
      AI_PARALLEL_GENERATION: "1"
    }, { ...deps, generator })
    expect(globalThis.fetch).toBe(original)
    expect(seen).toMatchObject([{ answerKeyCheck: "sampled", replace: true }, { totalSoal: 20 }])
    const report = read()
    expect(report).toMatchObject({
      source: "live",
      model: "gpt-6-luna",
      promptVersion: promptVersion(),
      calls: [{ stage: "generate" }, { stage: "blind-check" }, { stage: "rubric" }],
      comparison: { sharedCases: 1 }
    })
    expect(report.note).toMatch(/answer-key check: sampled.*replacement.*20 questions.*parallel/)
    expect(readdirSync(out).some((f) => f.endsWith(".md"))).toBe(true)
  })

  it("exits with an error when every case failed", async () => {
    const generator = () => () => Effect.succeed({ questions: [], error: "boom" })
    await expect(cli(live, env, { ...deps, generator })).rejects.toThrow(/Every case failed/)
    expect(read().cases[0].error).toBe("boom")
  })

  it("records a baseline from a complete run", async () => {
    const args = ["live", "--confirm-spend", "--limit", "all", "--max-cost-usd", "1"]
    await cli([...args, "--record-baseline", join(out, "baseline.json")])
    const saved = read("baseline.json")
    expect(saved.source).toBe("live")
    expect(saved.comparison).toBeUndefined()
  })

  it("reports pending calibration and guards live calibration", async () => {
    await expect(cli(["calibrate", "--sample", write("e.json", sample([], "human"))])).rejects.toThrow(/pending/)
    const args = ["calibrate", "--sample", write("s.json", sample([labelled("x")])), "--live"]
    await expect(cli(args)).rejects.toThrow(/--confirm-spend/)
    await cli([...args, "--confirm-spend", "--max-cost-usd", "1"])
    expect(read()).toMatchObject({
      labelSource: "synthetic",
      judgeModel: "gpt-6-luna",
      criteria: { gradeFit: { agreement: 0 } }
    })
  })
})
