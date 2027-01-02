import type { GeneratedQuestion, Question } from "@teacher-exam/shared"
import { Effect, Layer } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { examParams, fakeExamReply } from "../../__test__/fake-exam-ai"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { CurriculumServiceLive } from "../../api/services/curriculum-service"
import { ObjectStorage } from "../../api/services/object-storage"
import { AiGenerationError } from "../../errors"
import type { AiService, GenerateRawInput } from "../../services/AiService"
import { executeGenerateExam } from "../ai-generate"
import { AI_TIMEOUT_MESSAGE } from "../effect-ai/provider-http"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

type Reply = Effect.Effect<string, AiGenerationError>
let fixture: SqliteD1Fixture
let calls: Array<GenerateRawInput>
beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  calls = []
})
afterEach(() => {
  fixture.close()
  vi.unstubAllEnvs()
})

const ok = (questions: ReadonlyArray<unknown>) => Effect.succeed(JSON.stringify({ questions }))
const clean = (input: GenerateRawInput, call: number) => fakeExamReply(input.user, call * 100)

async function generate(reply: (input: GenerateRawInput, call: number) => Reply, input: Record<string, unknown> = {}) {
  const ai = {
    generateRaw: (request: GenerateRawInput) => {
      calls.push(request)
      return reply(request, calls.length)
    }
  } as unknown as AiService
  const layer = Layer.mergeAll(fixture.layer, CurriculumServiceLive, Layer.succeed(ObjectStorage, {} as never))
  const result = await Effect.runPromise(
    executeGenerateExam("teacher", {
      subject: "ipas",
      grade: 5,
      difficulty: "campuran",
      reviewMode: "fast",
      examType: "formatif",
      topics: ["Energi"],
      totalSoal: 10,
      ...input
    } as never, ai).pipe(Effect.provide(layer))
  )
  return result._tag === "success"
    ? { ...result, questions: result.body["questions"] as Array<Question> }
    : { ...result, questions: [] as Array<Question> }
}

const without = (questions: Array<GeneratedQuestion>, n: number) => questions.filter((q) => q.number !== n)

describe("targeted repair", () => {
  it("requests only the missing question and keeps the valid ones", async () => {
    const result = await generate((input, call) => ok(call === 1 ? without(clean(input, call), 4) : clean(input, call)))
    expect(calls).toHaveLength(2)
    expect(examParams(calls[1]!.user).jumlah_soal).toBe(1)
    expect(result.questions).toHaveLength(10)
    expect(result.questions[0]!.text).toContain("nomor 101 ")
    expect(result.questions[3]!.text).toContain("nomor 201 ")
    expect(result.questions.every((q) => q.status === "accepted" && q.cognitiveLevel === "C2")).toBe(true)
    expect(calls[0]!.figures).toBe(false)
  })

  it("stops after bounded repairs and remembers the intended type", async () => {
    const result = await generate(
      (input, call) => call === 1 ? ok(without(clean(input, call), 10)) : Effect.succeed("not json"),
      { composition: { mcqSingle: 8, mcqMulti: 0, trueFalse: 2 } }
    )
    expect(calls).toHaveLength(3)
    expect(result.questions[9]).toMatchObject({ generationFailed: true, intendedType: "true_false" })
  })

  it("keeps finished questions when a repair call fails", async () => {
    const result = await generate((input, call) =>
      call === 1
        ? ok(without(clean(input, call), 2))
        : Effect.fail(new AiGenerationError({ cause: "x", kind: "transient" }))
    )
    expect(result._tag).toBe("success")
    expect(result.questions[1]!.generationFailed).toBe(true)
  })
})

describe("generation budget", () => {
  it("fails with the timeout message and aborts the call", async () => {
    vi.stubEnv("AI_GENERATION_BUDGET_MS", "50")
    let aborted = false
    const result = await generate(() =>
      Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => (aborted = true))))
    )
    expect(result).toMatchObject({ _tag: "ai_error", message: AI_TIMEOUT_MESSAGE })
    expect(aborted).toBe(true)
  })

  it("keeps what finished before the budget ran out", async () => {
    vi.stubEnv("AI_GENERATION_BUDGET_MS", "200")
    const result = await generate((input, call) => call === 1 ? ok(without(clean(input, call), 2)) : Effect.never)
    expect(result.questions.filter((q) => q.generationFailed)).toHaveLength(1)
  })
})

describe("parallel generation", () => {
  const big = {
    totalSoal: 20,
    topics: ["Energi", "Gaya"],
    composition: { mcqSingle: 12, mcqMulti: 4, trueFalse: 4 }
  }

  it("merges parts into one consecutive sheet with the requested mix", async () => {
    vi.stubEnv("AI_PARALLEL_GENERATION", "1")
    const result = await generate((input, call) => ok(clean(input, call)), big)
    expect(calls.length).toBeGreaterThan(1)
    expect(result.questions.map((q) => q.number)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect(result.questions.filter((q) => q._tag === "mcq_multi")).toHaveLength(4)
    expect(result.questions.filter((q) => q.topic === "Gaya")).toHaveLength(10)
    expect(result.questions.filter((q) => q.difficulty === "sedang")).toHaveLength(10)
  })

  it("retries only the failed part", async () => {
    vi.stubEnv("AI_PARALLEL_GENERATION", "1")
    const result = await generate(
      (input, call) =>
        call === 1 ? Effect.fail(new AiGenerationError({ cause: "x", kind: "transient" })) : ok(clean(input, call)),
      big
    )
    expect(calls).toHaveLength(3)
    expect(calls[2]!.user).toBe(calls[0]!.user)
    expect(result.questions.some((q) => q.generationFailed)).toBe(false)
  })

  it("does not retry auth errors", async () => {
    vi.stubEnv("AI_PARALLEL_GENERATION", "1")
    const result = await generate(() => Effect.fail(new AiGenerationError({ cause: "no", kind: "auth" })), big)
    expect(result._tag).toBe("ai_error")
    expect(calls.length).toBeLessThanOrEqual(2)
  })
})

describe("quality gate", () => {
  it("holds flagged questions in fast mode", async () => {
    const result = await generate((input, call) => {
      const questions = clean(input, call)
      return ok([questions[0], { ...questions[0], number: 2 }, ...questions.slice(2)])
    })
    expect(result.questions[0]!.status).toBe("accepted")
    expect(result.questions[1]).toMatchObject({
      status: "pending",
      validationStatus: "needs_review",
      qualityFindings: [{ code: "near_duplicate" }]
    })
  })

  it("runs the answer key check only when requested", async () => {
    const reply = (input: GenerateRawInput, call: number) =>
      input.plainText
        ? Effect.succeed(JSON.stringify({ answers: [{ number: 1, answer: "d" }] }))
        : ok(clean(input, call))
    await generate(reply)
    expect(calls).toHaveLength(1)
    calls = []
    const result = await generate(reply, { answerKeyCheck: "always" })
    expect(calls).toHaveLength(2)
    expect(result.questions[0]).toMatchObject({ status: "pending", qualityFindings: [{ code: "answer_key_mismatch" }] })
  })
})
