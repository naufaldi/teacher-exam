import type { Question } from "@teacher-exam/shared"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { AiGenerationError } from "../../errors"
import type { AiService, GenerateRawInput } from "../../services/AiService"
import { checkAnswerKeys, selectForAnswerKeyCheck } from "../answer-key-check"

const base = {
  examId: "e",
  topic: "T",
  difficulty: "sedang",
  status: "accepted",
  validationStatus: null,
  validationReason: null,
  createdAt: ""
}
const options = { a: "10", b: "20", c: "30", d: "40" }
const single = (n: number) =>
  ({
    ...base,
    _tag: "mcq_single",
    id: `q${n}`,
    number: n,
    text: `Soal ${n}`,
    options,
    correct: "b"
  }) as unknown as Question
const multi = {
  ...base,
  _tag: "mcq_multi",
  id: "m",
  number: 2,
  text: "Pilih",
  options,
  correct: ["a", "c"]
} as unknown as Question
const tf = {
  ...base,
  _tag: "true_false",
  id: "t",
  number: 3,
  text: "Tentukan",
  statements: [{ text: "x", answer: true }, { text: "y", answer: false }, { text: "z", answer: true }]
} as unknown as Question

function fake(reply: unknown | AiGenerationError) {
  const calls: Array<GenerateRawInput> = []
  const ai = {
    generateRaw: (input: GenerateRawInput) => {
      calls.push(input)
      return reply instanceof AiGenerationError ? Effect.fail(reply) : Effect.succeed(JSON.stringify(reply))
    }
  } as unknown as AiService
  return { ai, calls }
}
const exam = { subject: "IPAS", grade: 5, material: "materi" }

describe("answer key check", () => {
  it("selects none, a spread sample or all", () => {
    const all = Array.from({ length: 20 }, (_, i) => single(i + 1))
    expect(selectForAnswerKeyCheck(all, "off")).toEqual([])
    expect(selectForAnswerKeyCheck(all, "always")).toHaveLength(20)
    const sample = selectForAnswerKeyCheck(all, "sampled")
    expect(sample).toHaveLength(5)
    expect(sample.at(-1)!.number).toBeGreaterThan(10)
  })

  it("solves without the key and flags disagreements", async () => {
    const { ai, calls } = fake({
      answers: [
        { number: 1, answer: "c" },
        { number: 2, answer: ["c", "a"] },
        { number: 3, answer: ["B", "B", "B"] }
      ]
    })
    const findings = await Effect.runPromise(checkAnswerKeys(ai, exam, [single(1), multi, tf], "always"))
    expect([...findings.keys()]).toEqual([1, 3])
    expect(findings.get(1)?.[0]?.code).toBe("answer_key_mismatch")
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ plainText: true, operation: "validation" })
    expect(calls[0]!.user).not.toMatch(/correct|answer/)
    expect(calls[0]!.system).toContain("materi")
  })

  it("makes no call when off and ignores provider failures", async () => {
    const { ai, calls } = fake(new AiGenerationError({ cause: "down" }))
    expect((await Effect.runPromise(checkAnswerKeys(ai, exam, [single(1)], "off"))).size).toBe(0)
    expect(calls).toHaveLength(0)
    expect((await Effect.runPromise(checkAnswerKeys(ai, exam, [single(1)], "always"))).size).toBe(0)
  })
})
