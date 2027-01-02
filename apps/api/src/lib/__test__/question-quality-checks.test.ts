import type { Question } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { checkReplacementQuality, checkSheetQuality, qualityScores } from "../question-quality-checks"

const STEMS = [
  "Hewan pemakan daging disebut",
  "Planet terdekat dari matahari adalah",
  "Alat pernapasan ikan bernama",
  "Perubahan wujud es menjadi air disebut",
  "Sumber energi utama bumi berasal dari",
  "Bagian tumbuhan tempat fotosintesis terjadi",
  "Gaya yang menarik benda ke bawah",
  "Bunyi tidak dapat merambat melalui",
  "Kutub magnet senama akan saling",
  "Contoh sumber daya alam terbarukan"
]
const LETTERS = ["a", "b", "c", "d"] as const

function q(number: number, overrides: Record<string, unknown> = {}): Question {
  return {
    _tag: "mcq_single",
    id: `q${number}`,
    examId: "e",
    number,
    text: `${STEMS[(number - 1) % 10]} ....`,
    topic: "Energi",
    difficulty: "sedang",
    status: "accepted",
    validationStatus: null,
    validationReason: null,
    createdAt: "",
    options: { a: `satu ${number}`, b: `dua ${number}`, c: `tiga ${number}`, d: `empat ${number}` },
    correct: LETTERS[number % 4],
    ...overrides
  } as unknown as Question
}
const sheet = (n = 10) => Array.from({ length: n }, (_, i) => q(i + 1))
const spec = {
  composition: { mcqSingle: 10, mcqMulti: 0, trueFalse: 0 },
  difficultyDist: { mudah: 1, sedang: 8, sulit: 1 },
  topics: ["Energi"]
}
const codes = (findings: ReadonlyMap<number, ReadonlyArray<{ code: string }>>) =>
  [...findings.values()].flat().map((f) => f.code)

describe("checkSheetQuality", () => {
  it("passes a clean sheet", () => {
    expect(codes(checkSheetQuality(sheet(), spec))).toEqual([])
  })

  it("flags duplicate options and near-duplicate questions", () => {
    const questions = sheet()
    questions[2] = q(3, { options: { a: "Akar", b: "akar ", c: "Daun", d: "Bunga" } })
    questions[5] = q(6, {
      text: questions[0]!.text.toUpperCase(),
      options: (questions[0] as any).options,
      correct: "b"
    })
    const findings = checkSheetQuality(questions, spec)
    expect(findings.get(3)?.[0]?.code).toBe("duplicate_options")
    expect(findings.get(6)?.[0]).toMatchObject({ code: "near_duplicate" })
    expect(findings.get(6)?.[0]?.message).toContain("1")
    expect(findings.has(1)).toBe(false)
  })

  it("does not treat the same stem with different numbers or keys as duplicates", () => {
    const questions = [
      q(1, { text: "Berapakah hasil dari 12 x 5 jika dikalikan lagi dengan 3?" }),
      q(2, { text: "Berapakah hasil dari 12 x 6 jika dikalikan lagi dengan 3?" }),
      q(3, { text: "Pecahan yang ditunjukkan daerah arsir pada gambar adalah" }),
      q(4, { text: "Pecahan yang ditunjukkan daerah arsir pada gambar adalah" })
    ]
    const small = {
      composition: { mcqSingle: 4, mcqMulti: 0, trueFalse: 0 },
      difficultyDist: { mudah: 0, sedang: 4, sulit: 0 },
      topics: ["Energi"]
    }
    expect(codes(checkSheetQuality(questions, small))).toEqual([])
  })

  it("flags surplus questions of the wrong type", () => {
    const findings = checkSheetQuality(sheet(), { ...spec, composition: { mcqSingle: 8, mcqMulti: 0, trueFalse: 2 } })
    expect(codes(findings)).toEqual(["type_mix", "type_mix"])
    expect(findings.has(10)).toBe(true)
  })

  it("flags a clearly off difficulty mix with a bounded number of flags", () => {
    const findings = checkSheetQuality(sheet(), { ...spec, difficultyDist: { mudah: 8, sedang: 2, sulit: 0 } })
    expect(codes(findings).every((code) => code === "difficulty_mix")).toBe(true)
    expect(codes(findings).length).toBeGreaterThan(0)
    expect(codes(findings).length).toBeLessThanOrEqual(3)
  })

  it("accepts a full sheet at the single level the teacher chose", () => {
    const chosen = { ...spec, difficultyDist: { mudah: 2, sedang: 6, sulit: 2 }, chosenDifficulty: "sedang" }
    expect(codes(checkSheetQuality(sheet(), chosen))).toEqual([])
    expect(codes(checkSheetQuality(sheet(), { ...chosen, chosenDifficulty: "mudah" }))).toContain("difficulty_mix")
  })

  it("flags a missing topic only when topics can be matched", () => {
    const topics = ["Bab 1: Energi", "Bab 2: Gaya"]
    const questions = sheet().map((item) => ({ ...item, topic: "Bab 1: Energi" }))
    expect(codes(checkSheetQuality(questions, { ...spec, topics }))).toEqual(["topic_coverage"])
    const numbered = sheet().map((item) => ({ ...item, topic: "1. Bab 1: Energi" }))
    expect(codes(checkSheetQuality(numbered, { ...spec, topics }))).toEqual(["topic_coverage"])
    const unmatched = sheet().map((item) => ({ ...item, topic: "Lain-lain" }))
    expect(codes(checkSheetQuality(unmatched, { ...spec, topics }))).toEqual([])
  })

  it("flags a lopsided answer key", () => {
    const findings = checkSheetQuality(sheet().map((item) => ({ ...item, correct: "a" }) as Question), spec)
    expect(codes(findings)).toContain("answer_balance")
    expect(codes(findings).length).toBeLessThanOrEqual(3)
  })

  it("records structural problems and skips placeholders", () => {
    const questions = sheet()
    questions[0] = q(1, { validationStatus: "needs_review", validationReason: "LaTeX validation failed: x" })
    questions[1] = q(2, { validationStatus: "needs_review", validationReason: "Kunci tidak sesuai diagram: y" })
    questions[9] = q(10, { generationFailed: true, options: { a: "—", b: "—", c: "—", d: "—" } })
    const findings = checkSheetQuality(questions, spec)
    expect(findings.get(1)?.[0]).toEqual({ code: "invalid_latex", message: "LaTeX validation failed: x" })
    expect(findings.get(2)?.[0]?.code).toBe("figure_mismatch")
    expect(findings.has(10)).toBe(false)
  })

  it("scores each check as the share of passing questions", () => {
    const questions = sheet()
    questions[2] = q(3, { options: { a: "x", b: "x", c: "y", d: "z" } })
    const scores = qualityScores(checkSheetQuality(questions, spec), 10)
    expect(scores["duplicate_options"]).toBe(0.9)
    expect(scores["near_duplicate"]).toBe(1)
    expect(scores["overall"]).toBe(0.9)
  })
})

it("checks one replacement against its siblings", () => {
  const sibling = q(1)
  const copy = q(2, { text: sibling.text, options: (sibling as any).options, correct: "b" })
  expect(checkReplacementQuality(copy, [sibling]).map((f) => f.code)).toEqual(["near_duplicate"])
  expect(checkReplacementQuality(q(2), [sibling])).toEqual([])
})
