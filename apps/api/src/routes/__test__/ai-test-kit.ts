import type { GeneratedQuestion } from "@teacher-exam/shared"
import { Effect } from "effect"
import { examParams, fakeAi, fakeExamReply } from "../../__test__/fake-exam-ai"
import { createTestApp, type TestAppOptions } from "../../__test__/sqlite-test-app"
import type { AiGenerationError } from "../../errors"
import type { AiService, GenerateRawInput } from "../../services/AiService"

export const BODY = {
  subject: "ipas",
  grade: 5,
  difficulty: "campuran",
  topics: ["Energi"],
  reviewMode: "fast",
  examType: "formatif",
  totalSoal: 10
}

export type Reply = (input: GenerateRawInput, call: number) => Effect.Effect<string, AiGenerationError>
export const ok = (questions: ReadonlyArray<unknown>) => Effect.succeed(JSON.stringify({ questions }))
export const clean = (input: GenerateRawInput, call: number) => fakeExamReply(input.user, call * 100)

/** Replies with the requested mix after editing it. */
export const edited =
  (edit: (questions: Array<GeneratedQuestion>, call: number) => ReadonlyArray<unknown>): Reply => (input, call) =>
    ok(edit(clean(input, call), call))

/** Test app whose AI records every generation call and answers with `reply`. */
export function generationApp(
  reply: Reply = edited((questions) => questions),
  options: TestAppOptions & { ai?: Partial<AiService> } = {}
) {
  const { ai, ...rest } = options
  const calls: Array<GenerateRawInput> = []
  const aiService = fakeAi({
    generateRaw: (input) => {
      calls.push(input)
      return reply(input, calls.length)
    },
    ...ai
  })
  const app = createTestApp({ ...rest, aiService })
  return {
    ...app,
    aiService,
    calls,
    generate: (input: Record<string, unknown> = {}) => app.post("/ai/generate", { ...BODY, ...input }),
    params: (i = 0) => examParams(calls[i]!.user) as any,
    prompt: (i = 0) => `${calls[i]!.system}\n${calls[i]!.user}`
  }
}
