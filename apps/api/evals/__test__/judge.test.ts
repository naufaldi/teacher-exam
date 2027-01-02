import { Effect } from "effect"
import { describe, expect, it, vi } from "vitest"
import { agreement, calibrate, LabelledSampleSchema, loadSample } from "../calibration"
import { decode } from "../errors"
import { blindCheck, type Complete, judgeRubric, makeHttpComplete } from "../judge"
import { makePricing, parsePrices, readUsage, summarizeUsage } from "../usage"
import {
  callModel,
  errorOf,
  evalCase,
  labelled,
  mcq,
  meter,
  multi,
  numbersIn,
  openAiBody,
  pass,
  respond,
  run,
  sample,
  trueFalse,
  usage
} from "./helpers"

const replying = (reply: unknown, seen: Array<string> = []): Complete => (prompt) =>
  Effect.sync(() => {
    seen.push(prompt.user)
    return typeof reply === "string" ? reply : JSON.stringify(reply)
  })
const context = { subject: "ipas" as const, grade: 5 as const, topics: evalCase().topics, material: "MATERI-SUMBER" }

describe("judges", () => {
  it("hides keys from the blind checker and flags disagreements and missing answers", async () => {
    const seen: Array<string> = []
    const qs = [mcq(1, "c", { validationReason: "SECRET-REASON" }), multi(2), trueFalse(3), mcq(4, "a")]
    const answers = [{ number: 1, answer: "C" }, { number: 2, answer: ["c", "a"] }, {
      number: 3,
      answer: [true, true, true]
    }]
    const fenced = "```json\n" + JSON.stringify({ answers }) + "\n```"
    expect(await run(blindCheck(replying(fenced, seen), context, qs))).toEqual({
      score: 0.5,
      disagreements: [{ number: 3, key: "BSB", answered: "BBB" }, { number: 4, key: "a", answered: "" }]
    })
    expect(seen[0]).toContain("Hewan apakah")
    expect(seen[0]).not.toMatch(/correct|"answer"|SECRET-REASON|: ?true|: ?false/)
    await errorOf(blindCheck(replying("nope"), context, qs))
  })

  it("shows material and key to the rubric judge and averages each criterion", async () => {
    const seen: Array<string> = []
    const verdicts = [{ number: 1, ...pass }, { number: 2, ...pass, gradeFit: false, note: "Terlalu sulit" }]
    const result = await run(judgeRubric(replying({ verdicts }, seen), context, [mcq(1), mcq(2)]))
    expect(seen[0]).toContain("MATERI-SUMBER")
    expect(seen[0]).toContain("correct")
    expect(result.scores).toEqual({ grounding: 1, gradeFit: 0.5, distractors: 1, clarity: 1 })
    expect(result.verdicts[1]?.note).toBe("Terlalu sulit")
    await errorOf(judgeRubric(replying({ verdicts: verdicts.slice(1) }), context, [mcq(1), mcq(2)]))
  })

  const openai = { AI_PROVIDER: "openai", OPENAI_API_KEY: "k" }
  const ask = (env: NodeJS.ProcessEnv, f: typeof fetch) =>
    Effect.runSync(makeHttpComplete(env, "m", f))({ system: "s", user: "u" })

  it.each([
    [openai, openAiBody("ok"), "https://api.openai.com/v1/responses", "authorization", "Bearer k", false],
    [
      { ...openai, OPENAI_BASE_URL: "https://x.test/v1/" },
      openAiBody("ok"),
      "https://x.test/v1/responses",
      "authorization",
      "Bearer k",
      undefined
    ],
    [
      { AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" },
      { content: [{ type: "text", text: "ok" }] },
      "https://api.anthropic.com/v1/messages",
      "x-api-key",
      "k",
      undefined
    ]
  ])("calls the provider over HTTP (%#)", async (env, body, url, header, key, store) => {
    const f = vi.fn(respond(body))
    expect(await run(ask(env, f))).toBe("ok")
    const [target, init] = f.mock.calls[0]!
    expect(target).toBe(url)
    expect(new Headers(init?.headers).get(header)).toBe(key)
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "m" })
    expect(JSON.parse(String(init?.body)).store).toBe(store)
  })

  it("fails on HTTP errors", async () => {
    expect(await errorOf(ask(openai, respond({}, 500)))).toContain("500")
  })
})

describe("calibration", () => {
  const fail = { ...pass, grounding: false }
  const load = (items: Array<unknown>) => Effect.runSync(decode(LabelledSampleSchema, sample(items), "sample"))

  it("computes raw agreement and Cohen's kappa", () => {
    expect(agreement([[true, true], [true, false], [false, false], [false, false]])).toEqual({
      n: 4,
      agreement: 0.75,
      kappa: 0.5
    })
    expect(agreement([[true, true], [true, true]])).toEqual({ n: 2, agreement: 1, kappa: null })
  })

  it("compares stored or live judge labels", async () => {
    const items = [labelled("a"), labelled("b", fail)]
    const expected = {
      labelSource: "synthetic",
      criteria: { grounding: { n: 2, agreement: 0.5 } },
      disagreements: [{ id: "b", criterion: "grounding", label: false, judge: true }]
    }
    expect(await run(calibrate(load(items.map((i) => ({ ...i, judge: pass })))))).toMatchObject(expected)

    const prompts: Array<string> = []
    const judge: Complete = (p) =>
      replying({ verdicts: numbersIn(p.user).map((number) => ({ number, ...pass })) }, prompts)(p)
    expect(await run(calibrate(load(items), judge))).toMatchObject(expected)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).not.toContain("labels")
  })

  it("refuses empty or unjudged samples and ships a valid file for human labels", async () => {
    await errorOf(calibrate(load([])))
    await errorOf(calibrate(load([labelled("a")])))
    expect(Effect.runSync(loadSample()).labelSource).toBe("human")
  })
})

describe("cost metering", () => {
  it("prices known and explicitly priced models only", async () => {
    const pricing = Effect.runSync(makePricing(["gpt-6-luna", "x"], Effect.runSync(parsePrices(["x=2,10"]))))
    expect(pricing("gpt-6-luna", { inputTokens: 100_000, outputTokens: 1_000_000 })).toBeCloseTo(0.51)
    expect(pricing("x", { inputTokens: 500_000, outputTokens: 100_000 })).toBeCloseTo(2)
    expect(await errorOf(makePricing(["mystery"], {}))).toContain("--price mystery=")
    await errorOf(parsePrices(["mystery=abc"]))
  })

  const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`
  it.each([
    [
      JSON.stringify({ usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } } }),
      100,
      40,
      20
    ],
    [
      JSON.stringify({
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 30, cache_creation_input_tokens: 7 }
      }),
      47,
      30,
      5
    ],
    [JSON.stringify({ usage: { prompt_tokens: 8, completion_tokens: 2 } }), 8, 0, 2],
    [`event: response.completed\n${event({ response: usage(9, 3) })}`, 9, 0, 3],
    [event({ message: usage(11, 1) }) + event({ usage: { output_tokens: 6 } }), 11, 0, 6]
  ])("reads usage %#", (body, inputTokens, cachedInputTokens, outputTokens) => {
    expect(readUsage(body)).toEqual({ inputTokens, cachedInputTokens, outputTokens })
  })

  it("records every model call, including failures, and leaves the body readable", async () => {
    const m = meter()
    m.stage("case-1", "generate")
    await m.wrap(respond({}))("https://dns.google/resolve?name=x")
    await callModel(m.wrap(respond({ error: "nope" }, 429)))
    await expect(callModel(m.wrap(() => Promise.reject(new Error("down"))))).rejects.toThrow()
    expect(m.calls.map((c) => [c.status, c.costUsd])).toEqual([[429, 0], [0, 0]])
    const res = await callModel(m.wrap(respond({ status: "incomplete", ...usage(100_000, 1_000_000) })))
    expect((await res.json()).status).toBe("incomplete")
    expect(m.calls[2]).toMatchObject({ caseId: "case-1", stage: "generate", model: "gpt-6-luna", status: 200 })
    expect(summarizeUsage(m.calls)).toMatchObject({
      calls: 3,
      failedCalls: 2,
      inputTokens: 100_000,
      outputTokens: 1_000_000
    })
    expect(m.stopReason()).toBeNull()
  })

  it("refuses further calls once the cost limit is reached", async () => {
    const m = meter(0.5)
    const inner = vi.fn(respond(usage(0, 1_000_000)))
    await callModel(m.wrap(inner))
    await expect(callModel(m.wrap(inner))).rejects.toThrow(/cost limit/)
    expect(inner).toHaveBeenCalledTimes(1)
    expect(m.stopReason()).toMatch(/cost limit/)
  })

  it("stops on missing usage and on unpriced models", async () => {
    const unmetered = meter()
    await callModel(unmetered.wrap(respond({ output: [] })))
    expect(unmetered.stopReason()).toMatch(/no token usage/)
    const unpriced = meter()
    await expect(callModel(unpriced.wrap(respond(usage(1, 1))), "other")).rejects.toThrow(/other/)
    expect(unpriced.stopReason()).toMatch(/other/)
  })
})
