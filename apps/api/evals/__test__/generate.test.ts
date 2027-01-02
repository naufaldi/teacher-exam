import { Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeExamReply, fakeQuestion } from "../../src/__test__/fake-exam-ai"
import { AiGenerationError } from "../../src/errors"
import { makeFakeQuestionShape } from "../../src/lib/ai-generate-mappers"
import { type AiService, createDefaultAiService, type GenerateInput } from "../../src/services/AiService"
import { loadDataset } from "../dataset"
import { makeGenerator } from "../generate"
import { makeMeter, makePricing } from "../usage"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const { cases } = Effect.runSync(loadDataset())
const sheet = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => makeFakeQuestionShape(i + 1)))
const fakeAi = (generateRaw: AiService["generateRaw"]) => ({ generateRaw }) as unknown as AiService
const first = cases[0]

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("generator", () => {
  it("generates every dataset case through executeGenerateExam", async () => {
    const seen: Array<{ system: string; user: string; pdfBytes?: Buffer }> = []
    const generate = makeGenerator(fakeAi((input) =>
      Effect.sync(() => {
        seen.push(input)
        return sheet(10)
      })
    ))
    for (const c of cases) {
      const result = await Effect.runPromise(generate(c))
      expect(result.error, c.id).toBeUndefined()
      expect(result.questions, c.id).toHaveLength(c.totalSoal)
    }
    expect(seen.some((s) => (s.system + s.user).includes("evaporasi"))).toBe(true)
    const attached = seen.filter((s) => s.pdfBytes !== undefined)
    expect(attached.length).toBeGreaterThanOrEqual(cases.filter((c) => c.pdf?.attachPdf).length)
    expect(attached[0]?.pdfBytes?.subarray(0, 4).toString()).toBe("%PDF")
  }, 30_000)

  it("drops salvage placeholders", async () => {
    const result = await Effect.runPromise(makeGenerator(fakeAi(() => Effect.succeed(sheet(8))))(first))
    expect(result.questions.length).toBeGreaterThanOrEqual(8)
    expect(result.questions.every((q) => q.text.startsWith("Soal simulasi"))).toBe(true)
  })

  it("counts repair rounds and keeps production findings", async () => {
    let n = 0
    const ai = fakeAi((input) =>
      Effect.sync(() => {
        const reply = fakeExamReply(input.user, n * 100)
        return JSON.stringify(n++ === 0 ? reply.slice(2).map((q) => ({ ...q, number: q.number - 2 })) : reply)
      })
    )
    const result = await Effect.runPromise(makeGenerator(ai)(first))
    expect(result.questions).toHaveLength(10)
    expect(result.repairRounds).toBe(1)
    expect(result.questions.every((q) => q.findings !== undefined)).toBe(true)
  })

  it("runs the production key check and a guided replacement on request", async () => {
    const stages: Array<string> = []
    const requests: Array<GenerateInput> = []
    const ai = {
      generateRaw: (input: { user: string; plainText?: boolean }) =>
        Effect.succeed(
          input.plainText === true
            ? JSON.stringify({ answers: [{ number: 1, answer: "d" }] })
            : JSON.stringify(fakeExamReply(input.user))
        ),
      generate: (input: GenerateInput) => {
        requests.push(input)
        return Effect.succeed([fakeQuestion({ nomor: 1, jenis: "mcq_single", kesulitan: "sedang", topik: "x" }, 77)])
      }
    } as unknown as AiService
    const generate = makeGenerator(ai, {
      answerKeyCheck: "always",
      replace: true,
      stage: (s) => stages.push(s)
    })
    const result = await Effect.runPromise(generate(first))
    expect(result.questions[0]?.findings).toContain("answer_key_mismatch")
    expect(result.answerKeyChecked).toBe(true)
    expect(result.replacement?.text).toContain("77")
    expect(requests[0]?.user).toContain("arahan")
    expect(stages).toEqual(["answer-key-check", "replace"])

    const broken = { ...ai, generate: () => Effect.fail(new AiGenerationError({ cause: "nope" })) }
    const partial = await Effect.runPromise(makeGenerator(broken, { replace: true })(first))
    expect(partial.questions).toHaveLength(10)
    expect(partial.replacementError).toContain("nope")
  })

  it("reports generation failures", async () => {
    const ai = fakeAi(() => Effect.fail(new AiGenerationError({ cause: "boom" })))
    const result = await Effect.runPromise(makeGenerator(ai)(first))
    expect(result.questions).toEqual([])
    expect(result.error).toContain("boom")
  })

  it("meters failed and fallback calls made by the real AI service", async () => {
    vi.stubEnv("AI_PROVIDER", "openai")
    vi.stubEnv("OPENAI_API_KEY", "test-key")
    vi.stubEnv("OPENAI_BASE_URL", "https://provider.test/v1")
    vi.stubEnv("AI_MODEL", "gpt-6-luna")
    const meter = makeMeter({
      pricing: Effect.runSync(makePricing(["gpt-6-luna"], {})),
      limitUsd: 1,
      fallbackModel: "gpt-6-luna"
    })
    let n = 0
    vi.stubGlobal(
      "fetch",
      meter.wrap(
        (async () =>
          Response.json({
            status: "completed",
            output: [{ type: "message", content: [{ type: "output_text", text: n++ === 0 ? "not json" : sheet(10) }] }],
            usage: { input_tokens: 1000, output_tokens: 100 }
          })) as typeof fetch
      )
    )
    const result = await Effect.runPromise(makeGenerator(createDefaultAiService())(first))
    expect(result.questions).toHaveLength(10)
    expect(meter.calls.length).toBeGreaterThanOrEqual(2)
    expect(meter.calls).toHaveLength(n)
    expect(meter.calls.every((c) => c.inputTokens === 1000)).toBe(true)
  })
})
