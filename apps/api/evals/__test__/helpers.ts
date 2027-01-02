import type { AnswerLetter } from "@teacher-exam/shared"
import type { EvalCase } from "../dataset"
import type { EvalQuestion } from "../scorers"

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
