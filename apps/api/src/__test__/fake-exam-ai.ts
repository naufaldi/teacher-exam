import type { GeneratedQuestion, QuestionDifficulty, QuestionType } from "@teacher-exam/shared"
import { Effect, Stream } from "effect"
import type { AiService } from "../services/AiService"

type Slot = { nomor: number; jenis: QuestionType; kesulitan: QuestionDifficulty; topik: string }
export type ExamParams = {
  jumlah_soal: number
  topik: string
  distribusi_kesulitan: Record<QuestionDifficulty, number>
  composition_soal: Record<QuestionType, number>
  rencana_soal?: Array<Slot>
}

export const examParams = (user: string): ExamParams => JSON.parse(user.slice(user.indexOf("{")))

const expand = <K extends string>(counts: Record<K, number>) =>
  (Object.entries(counts) as Array<[K, number]>).flatMap(([key, n]) => Array.from({ length: n }, () => key))

/** Builds a clean question that satisfies the requested slot. */
export function fakeQuestion(slot: Slot, seed: number): GeneratedQuestion {
  const base = {
    number: slot.nomor,
    text: `Pertanyaan unik nomor ${seed} tentang materi ${slot.topik}`,
    topic: slot.topik,
    difficulty: slot.kesulitan,
    cognitive_level: "C2" as const
  }
  const options = {
    option_a: `alfa ${seed}`,
    option_b: `beta ${seed}`,
    option_c: `gama ${seed}`,
    option_d: `delta ${seed}`
  }
  if (slot.jenis === "true_false") {
    return {
      ...base,
      _tag: "true_false",
      statements: [{ text: `satu ${seed}`, answer: "B" }, { text: `dua ${seed}`, answer: "S" }, {
        text: `tiga ${seed}`,
        answer: "B"
      }]
    }
  }
  if (slot.jenis === "mcq_multi") return { ...base, ...options, _tag: "mcq_multi", correct_answers: ["a", "c"] }
  return { ...base, ...options, _tag: "mcq_single", correct_answer: (["a", "b", "c", "d"] as const)[seed % 4]! }
}

/** Answers an exam prompt with exactly the requested mix. */
export function fakeExamReply(user: string, seedOffset = 0): Array<GeneratedQuestion> {
  const params = examParams(user)
  const types = expand(params.composition_soal)
  const levels = expand(params.distribusi_kesulitan)
  const topics = params.topik.split("\n").map((t) => t.replace(/^\d+\. /, ""))
  const slots = params.rencana_soal ?? types.map((jenis, i) => ({
    nomor: i + 1,
    jenis,
    kesulitan: levels[i] ?? "sedang",
    topik: topics[i % topics.length] ?? ""
  }))
  return slots.map((slot, i) => fakeQuestion(slot, seedOffset + i + 1))
}

/** AiService fake that answers exam prompts with the requested mix; override any method. */
export function fakeAi(overrides: Partial<AiService> = {}): AiService {
  let seed = 0
  return {
    generate: ({ expectedCount }) =>
      Effect.succeed(
        Array.from(
          { length: expectedCount },
          (_, i) =>
            fakeQuestion({ nomor: i + 1, jenis: "mcq_single", kesulitan: "sedang", topik: "Energi" }, ++seed + 100)
        )
      ),
    generateRaw: ({ plainText, user }) => {
      if (plainText) return Effect.succeed("[]")
      seed += 100
      return Effect.succeed(JSON.stringify(fakeExamReply(user, seed)))
    },
    validateCurriculum: ({ expectedCount }) =>
      Effect.succeed(
        Array.from(
          { length: expectedCount },
          (_, i) => ({ number: i + 1, status: "valid" as const, reason: "Sesuai CP." })
        )
      ),
    streamDiscussion: () => Stream.succeed("Pembahasan"),
    ...overrides
  } as AiService
}
