import type { AnswerLetter } from "@teacher-exam/shared"
import { Effect } from "effect"
import type { EvalCase } from "../dataset"
import type { EvalError } from "../errors"
import type { EvalQuestion } from "../scorers"
import { makeMeter, makePricing } from "../usage"

export const evalCase = (overrides: Partial<EvalCase> = {}): EvalCase => ({
  id: "case-1",
  subject: "ipas",
  grade: 5,
  examType: "formatif",
  difficulty: "campuran",
  topics: ["Bab 3: Harmoni dalam Ekosistem"],
  totalSoal: 4,
  ...overrides
})

const STEMS = [
  "Hewan apakah yang memakan tumbuhan saja?",
  "Sebutkan peran jamur dalam rantai makanan!",
  "Mengapa populasi katak menurun saat sawah disemprot racun?",
  "Organisme produsen pada ekosistem kolam adalah ..."
]

export const mcq = (
  number: number,
  correct: AnswerLetter = "a",
  extra: Partial<Extract<EvalQuestion, { _tag: "mcq_single" }>> = {}
): EvalQuestion => ({
  _tag: "mcq_single",
  number,
  text: STEMS[(number - 1) % STEMS.length] ?? "",
  topic: "Bab 3: Harmoni dalam Ekosistem",
  difficulty: "sedang",
  options: { a: "Rusa", b: "Harimau", c: "Elang", d: "Ular" },
  correct,
  ...extra
})

export const multi = (number: number): EvalQuestion => ({
  _tag: "mcq_multi",
  number,
  text: "Pilih dua komponen abiotik!",
  topic: "Bab 3: Harmoni dalam Ekosistem",
  difficulty: "sedang",
  options: { a: "Air", b: "Padi", c: "Cahaya", d: "Tikus" },
  correct: ["a", "c"]
})

export const trueFalse = (number: number, statements = ["Padi produsen", "Ular herbivora", "Jamur pengurai"]) =>
  ({
    _tag: "true_false",
    number,
    text: "Tentukan apakah pernyataan berikut benar (B) atau salah (S):",
    topic: "Bab 3: Harmoni dalam Ekosistem",
    difficulty: "sedang",
    statements: statements.map((text, i) => ({ text, answer: i !== 1 }))
  }) satisfies EvalQuestion

export const balanced = [mcq(1, "a"), mcq(2, "b"), mcq(3, "c"), mcq(4, "d")]
export const pass = { grounding: true, gradeFit: true, distractors: true, clarity: true }
export const labelled = (id: string, labels = pass) => ({
  id,
  subject: "ipas",
  grade: 5,
  topics: evalCase().topics,
  question: mcq(1),
  labels
})
export const sample = (items: Array<unknown>, labelSource = "synthetic") => ({
  version: 1,
  labelSource,
  labelledBy: "test",
  items
})

export const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
export const errorOf = async <A>(effect: Effect.Effect<A, EvalError>) => (await run(Effect.flip(effect))).message

const pricing = Effect.runSync(makePricing(["gpt-6-luna"], {}))
export const meter = (limitUsd = 10) => makeMeter({ pricing, limitUsd, fallbackModel: "gpt-6-luna" })
export const usage = (input: number, output: number) => ({ usage: { input_tokens: input, output_tokens: output } })
export const respond = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as typeof fetch
export const callModel = (f: typeof fetch, model = "gpt-6-luna", extra = {}) =>
  f("https://provider.test/v1/responses", { method: "POST", body: JSON.stringify({ model, ...extra }) })
export const openAiBody = (text: string, input = 100, output = 50) => ({
  status: "completed",
  output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text }] }],
  ...usage(input, output)
})
export const numbersIn = (user: string) => [...user.matchAll(/"number": ?(\d+)/g)].map((m) => Number(m[1]))
