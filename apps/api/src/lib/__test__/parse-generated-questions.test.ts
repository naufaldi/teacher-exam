import type { GeneratedQuestion } from "@teacher-exam/shared"
import { Effect, Either } from "effect"
import { describe, expect, it } from "vitest"
import { convertGeneratedToQuestion, diagramValidationReason, makeFakeQuestionShape } from "../ai-generate-mappers"
import { attachTopicDiagram } from "../attach-topic-diagram"
import { validateGeneratedQuestionLatex, validateLatexText } from "../latex-validator"
import { normalizeGeneratedQuestionItem } from "../normalize-ai-output"
import { normalizeGeneratedQuestionLatexFields, normalizeMatematikaLatexField } from "../normalize-matematika-latex"
import { parseGeneratedQuestions, parseGeneratedQuestionsStrict } from "../parse-generated-questions"
import { parseAiJsonArray, repairAiJson } from "../repair-ai-json"
import { supportsFigures } from "../should-validate-latex"

const mcq = (number: number, extra: Record<string, unknown> = {}) =>
  ({ ...makeFakeQuestionShape(number), ...extra }) as GeneratedQuestion
const multi = (extra: Record<string, unknown> = {}) =>
  mcq(1, { _tag: "mcq_multi", correct_answers: ["a", "b"], ...extra })
const tf = (text: string) =>
  ({
    _tag: "true_false",
    number: 1,
    text: "Tentukan",
    topic: "T",
    difficulty: "mudah",
    statements: [{ text, answer: "B" }, { text: "dua", answer: "S" }, { text: "tiga", answer: "B" }]
  }) as GeneratedQuestion
const json = (...items: Array<unknown>) => JSON.stringify(items)
const parse = (raw: string, count: number) => Either.getOrThrow(parseGeneratedQuestions(raw, count))

describe("parsing", () => {
  it("keeps valid items in order and reports failed and missing ones", () => {
    const result = parse(json(mcq(3), mcq(1), mcq(1, { text: "dup" }), mcq(2, { correct_answer: "z" }), mcq(9)), 5)
    expect(result.valid).toEqual([mcq(1), mcq(3)])
    expect(result.failed).toMatchObject([{ index: 3 }, { index: 4, error: "number 9 out of range 1..5" }])
    expect(result.missingNumbers).toEqual([2, 4, 5])
  })

  it.each([
    ["```json\n{\"questions\":" + json(mcq(1)) + "}\n```", {}],
    [json(mcq(1)).replace("\"A\"", " Rp350.000"), { option_a: "Rp350.000" }],
    [json(mcq(1)).replace("\"Soal simulasi 1\"", " Rp350.000"), { text: "Rp350.000" }],
    [json(mcq(1, { correct_answer: "B", difficulty: " Hard ", cognitive_level: "c3" })), {
      correct_answer: "b",
      difficulty: "sulit",
      cognitive_level: "C3"
    }]
  ])("repairs %s", (raw, expected) => {
    expect(parse(raw, 1).valid[0]).toMatchObject(expected)
  })

  it.each(["not json", "{}", json({ bad: true })])("rejects %s", (raw) => {
    expect(Either.isLeft(parseGeneratedQuestions(raw, 3))).toBe(true)
  })

  it("requires every item in strict mode", async () => {
    const strict = (raw: string, count: number) =>
      Effect.runPromise(Effect.either(parseGeneratedQuestionsStrict(raw, count)))
    expect(await strict(json(mcq(1)), 1)).toEqual(Either.right([mcq(1)]))
    expect(Either.isLeft(await strict(json(mcq(1)), 2))).toBe(true)
    expect(Either.isLeft(await strict("x", 1))).toBe(true)
  })

  it("normalizes multi and true/false answers and leaves valid JSON alone", () => {
    const statements = [{ answer: "Benar" }, { answer: "Salah" }, { answer: "B" }]
    expect(normalizeGeneratedQuestionItem({ statements, correct_answers: ["A", "C"], cognitive_level: null }))
      .toEqual({ statements: [{ answer: "B" }, { answer: "S" }, { answer: "B" }], correct_answers: ["a", "c"] })
    const valid = json(mcq(1, { option_a: "Rp350.000" }))
    expect(repairAiJson(valid)).toBe(valid)
    expect(parseAiJsonArray("{\"items\":[1]}", "items")).toEqual([1])
  })
})

describe("LaTeX", () => {
  it.each([
    "Soal $\\frac{3}{4}$ bagian",
    "Soal tanpa notasi matematika",
    "Hasil dari $1824 \\div 12$ adalah ....",
    "$Satu liter minyak goreng harganya Rp18.500. Bu Ratna membeli $\\frac{3}{4}$ liter."
  ])("accepts %s", (text) => expect(validateLatexText(text)).toEqual({ _tag: "valid" }))

  it.each([
    ["Soal $\\frac{3}{4}", /./],
    ["Hasil dari 1.824 \\div 12 adalah ....", /outside delimiters/],
    ["Harga $Rp18.500$ per liter", /./],
    ["Hasil dari $124 imes 36$ adalah ....", /imes/],
    ["rac{3}{5}", /rac\{/],
    ["Hitung $banyak sekali kata dalam kalimat ini$ ya", /Narrative/],
    ["Hitung $\\frac{1}{$ ya", /Invalid LaTeX/]
  ])("rejects %s", (text, reason) => {
    expect(validateLatexText(text)).toEqual({ _tag: "invalid", reason: expect.stringMatching(reason) })
  })

  it.each([
    ["$Satu liter minyak goreng $\\frac{3}{4}$ liter.", "Satu liter minyak goreng $\\frac{3}{4}$ liter."],
    ["Hasil dari 5.678 + 3.421 adalah ....", "Hasil dari 5.678 + 3.421 adalah ...."],
    ["Hasil dari $124 imes 36$ adalah ....", "Hasil dari $124 \\times 36$ adalah ...."]
  ])("normalizes %s", (text, expected) => expect(normalizeMatematikaLatexField(text)).toBe(expected))

  it.each([
    (text: string) => mcq(1, { option_d: text }),
    (text: string) => multi({ option_d: text }),
    tf
  ])("checks and normalizes every field of shape %#", (shape) => {
    expect(validateGeneratedQuestionLatex(shape("rac{3}{5}"))._tag).toBe("invalid")
    expect(validateGeneratedQuestionLatex(shape("12"))._tag).toBe("valid")
    expect(normalizeGeneratedQuestionLatexFields(shape("$Dua apel"))).toEqual(shape("Dua apel"))
  })

  it.each(
    [
      ["matematika", "Matematika", true],
      [undefined, "matematika", true],
      [undefined, "IPAS", false]
    ] as const
  )("treats %s / %s as math: %s (#233)", (subject, label, math) => {
    expect(supportsFigures(subject, label)).toBe(math)
  })
})

describe("diagrams", () => {
  const meta = { id: "q", examId: "e", number: 1, status: "accepted" as const, createdAt: new Date(0) }
  const circle = { type: "circle", radius: 7, measure: { kind: "area" } }

  it.each([
    ["49π", circle, null],
    ["154", circle, "Kunci tidak sesuai diagram: diagram 49π; teks kunci 154"],
    ["154", { type: "circle", radius: 7, label: "r = 7 cm" }, "Diagram belum menyatakan besaran yang ditanyakan."]
  ])("checks key %s against %j", (key, figure, reason) => {
    const q = convertGeneratedToQuestion(mcq(1, { option_a: key, figure }), meta)
    expect(q).toMatchObject({
      figure: reason ? null : figure,
      validationStatus: reason ? "needs_review" : null,
      validationReason: reason
    })
    if (key === "154" && figure === circle) {
      expect(diagramValidationReason({ ...q, figure } as never, "edit")).toBe(reason)
    }
  })

  it("allows an unmeasured diagram on edit and flags invalid LaTeX", () => {
    const q = convertGeneratedToQuestion(mcq(1), meta, { _tag: "invalid", reason: "x" })
    expect(q).toMatchObject({ validationStatus: "needs_review", validationReason: "LaTeX validation failed: x" })
    expect(diagramValidationReason({ ...q, figure: { type: "circle", radius: 7 } } as never, "edit")).toBeNull()
  })

  it.each([
    [2, "Pecahan", "$\\frac{1}{2}$", { type: "fraction", denominator: 2, shaded: 1, measure: "value", form: "circle" }],
    [1, "Garis bilangan", "4", {
      type: "number_line",
      min: 0,
      max: 10,
      step: 1,
      marks: [{ value: 4 }],
      measure: { kind: "value", index: 0 }
    }],
    [1, "Membaca jam", "7:30", { type: "clock", hour: 7, minute: 30, measure: "time" }],
    [1, "Bab 6 Pengukuran", "7:30", { type: "clock", hour: 7, minute: 30, measure: "time" }],
    [1, "Diagram batang", "5", {
      type: "bar_chart",
      bars: [{ name: "A", value: 5 }],
      measure: { kind: "value", index: 0 }
    }],
    [3, "Pecahan", "12", undefined],
    [1, "Teks Narasi", "$\\frac{3}{4}$", undefined],
    [1, "Pinjam buku", "7:30", undefined]
  ])("attaches a diagram for #%i %s = %s", (number, topic, key, figure) => {
    const q = mcq(number, { topic, option_a: key, option_b: "1/5", option_c: "1/8", option_d: "2/7" })
    expect(attachTopicDiagram(q, [topic]).figure).toEqual(figure)
  })
})
