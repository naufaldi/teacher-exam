import { Effect, Either } from "effect"
import { describe, expect, it } from "vitest"
import { blindCheck, type Complete, judgeRubric, makeHttpComplete } from "../judge"
import { evalCase, mcq, multi, trueFalse } from "./helpers"

const replying = (reply: unknown, seen: Array<string> = []): Complete => (prompt) =>
  Effect.sync(() => {
    seen.push(prompt.user)
    return typeof reply === "string" ? reply : JSON.stringify(reply)
  })

const context = { subject: "ipas" as const, grade: 5 as const, topics: evalCase().topics, material: "MATERI-SUMBER" }
const pass = { grounding: true, gradeFit: true, distractors: true, clarity: true }

describe("blind answer check", () => {
  it("hides the answer key and validation notes from the checker", async () => {
    const seen: Array<string> = []
    const qs = [mcq(1, "c", { validationReason: "SECRET-REASON" }), multi(2), trueFalse(3)]
    await Effect.runPromise(blindCheck(replying({ answers: [] }, seen), context, qs))
    expect(seen[0]).toContain("Hewan apakah")
    expect(seen[0]).not.toMatch(/correct|"answer"|SECRET-REASON|: ?true|: ?false/)
  })

  it("flags disagreements and missing answers", async () => {
    const qs = [mcq(1, "c"), multi(2), trueFalse(3), mcq(4, "a")]
    const reply = {
      answers: [
        { number: 1, answer: "C" },
        { number: 2, answer: ["c", "a"] },
        { number: 3, answer: [true, true, true] }
      ]
    }
    const result = await Effect.runPromise(blindCheck(replying(reply), context, qs))
    expect(result.score).toBe(0.5)
    expect(result.disagreements).toEqual([
      { number: 3, key: "BSB", answered: "BBB" },
      { number: 4, key: "a", answered: "" }
    ])
  })

  it("accepts fenced JSON and fails on malformed output", async () => {
    const fenced = "```json\n{\"answers\":[{\"number\":1,\"answer\":\"a\"}]}\n```"
    expect((await Effect.runPromise(blindCheck(replying(fenced), context, [mcq(1)]))).score).toBe(1)
    const bad = await Effect.runPromise(Effect.either(blindCheck(replying("nope"), context, [mcq(1)])))
    expect(Either.isLeft(bad)).toBe(true)
  })
})

describe("rubric judge", () => {
  it("shows material and key, and averages each criterion", async () => {
    const seen: Array<string> = []
    const reply = {
      verdicts: [
        { number: 1, ...pass },
        { number: 2, ...pass, gradeFit: false, note: "Terlalu sulit" }
      ]
    }
    const result = await Effect.runPromise(judgeRubric(replying(reply, seen), context, [mcq(1), mcq(2)]))
    expect(seen[0]).toContain("MATERI-SUMBER")
    expect(seen[0]).toContain("correct")
    expect(result.scores).toEqual({ grounding: 1, gradeFit: 0.5, distractors: 1, clarity: 1 })
    expect(result.verdicts[1]?.note).toBe("Terlalu sulit")
  })

  it("fails when a verdict is missing", async () => {
    const reply = { verdicts: [{ number: 1, ...pass }] }
    const result = await Effect.runPromise(
      Effect.either(judgeRubric(replying(reply), context, [mcq(1), mcq(2)]))
    )
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("http judge client", () => {
  const capture = (body: unknown, status = 200) => {
    const sent: Array<{ url: string; body: Record<string, unknown>; headers: Headers }> = []
    const f = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) })
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
    return { sent, f }
  }

  it("calls the OpenAI Responses API", async () => {
    const { f, sent } = capture({
      output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "ok" }] }]
    })
    const complete = Effect.runSync(
      makeHttpComplete({ AI_PROVIDER: "openai", OPENAI_API_KEY: "k", OPENAI_BASE_URL: "https://x.test/v1/" }, "m", f)
    )
    expect(await Effect.runPromise(complete({ system: "s", user: "u" }))).toBe("ok")
    expect(sent[0]?.url).toBe("https://x.test/v1/responses")
    expect(sent[0]?.body["model"]).toBe("m")
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer k")
  })

  it("calls the Anthropic messages API", async () => {
    const { f, sent } = capture({ content: [{ type: "text", text: "hi" }] })
    const complete = Effect.runSync(makeHttpComplete({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" }, "m", f))
    expect(await Effect.runPromise(complete({ system: "s", user: "u" }))).toBe("hi")
    expect(sent[0]?.url).toBe("https://api.anthropic.com/v1/messages")
    expect(sent[0]?.headers.get("x-api-key")).toBe("k")
  })

  it("fails on HTTP errors", async () => {
    const { f } = capture({}, 500)
    const complete = Effect.runSync(makeHttpComplete({ AI_PROVIDER: "openai", OPENAI_API_KEY: "k" }, "m", f))
    const result = await Effect.runPromise(Effect.either(complete({ system: "s", user: "u" })))
    expect(Either.isLeft(result) && result.left.message).toContain("500")
  })
})
