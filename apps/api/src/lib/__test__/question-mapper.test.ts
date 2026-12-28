import { describe, expect, test } from "vitest"
import { mapQuestionRow, questionToRow, rowToQuestion } from "../question-mapper"

const baseRow = {
  id: "q_1",
  examId: "e_1",
  number: 1,
  text: "Apa ibukota?",
  topic: "Geografi",
  difficulty: "mudah",
  status: "accepted" as const,
  validationStatus: null,
  validationReason: null,
  createdAt: "2024-01-01T00:00:00Z"
}

describe("rowToQuestion", () => {
  test("maps legacy mcq_single row (payload null, flat options)", () => {
    const result = rowToQuestion({
      ...baseRow,
      type: "mcq_single",
      optionA: "Jakarta",
      optionB: "Bandung",
      optionC: "Surabaya",
      optionD: "Medan",
      correctAnswer: "a",
      payload: null
    })
    expect(result._tag).toBe("mcq_single")
    expect(result.figure).toBeNull()
    if (result._tag === "mcq_single") {
      expect(result.options.a).toBe("Jakarta")
      expect(result.correct).toBe("a")
    }
  })

  test("maps sourcePage from payload and writes it back", () => {
    const row = {
      ...baseRow,
      type: "mcq_single",
      optionA: "Jakarta",
      optionB: "Bandung",
      optionC: "Surabaya",
      optionD: "Medan",
      correctAnswer: "a",
      payload: { sourcePage: 4 }
    }
    const question = rowToQuestion(row)
    expect(question.sourcePage).toBe(4)
    expect(questionToRow(question).payload).toEqual({ sourcePage: 4 })
  })

  test("maps a soal image beside a geometry figure", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`
    const result = rowToQuestion({
      ...baseRow,
      type: "mcq_single",
      optionA: "Pohon",
      optionB: "Batu",
      optionC: "Sungai",
      optionD: "Gunung",
      correctAnswer: "a",
      payload: {
        figure: { type: "circle", radius: 7, label: "r = 7 cm" },
        image: { source: "svg", svg }
      }
    })
    expect(result.figure).toEqual({ type: "circle", radius: 7, label: "r = 7 cm" })
    expect(result.image).toEqual({ source: "svg", svg })
    const row = questionToRow(result)
    expect(row.payload).toEqual({
      figure: { type: "circle", radius: 7, label: "r = 7 cm" },
      image: { source: "svg", svg }
    })
  })

  test("maps figure from payload for a persisted mcq_single row", () => {
    const result = rowToQuestion({
      ...baseRow,
      type: "mcq_single",
      optionA: "154 cm²",
      optionB: "44 cm²",
      optionC: "22 cm²",
      optionD: "49 cm²",
      correctAnswer: "a",
      payload: { figure: { type: "circle", radius: 7, label: "r = 7 cm" } }
    })
    expect(result.figure).toEqual({ type: "circle", radius: 7, label: "r = 7 cm" })
  })

  test("maps mcq_multi row (payload present, legacy cols null)", () => {
    const result = rowToQuestion({
      ...baseRow,
      type: "mcq_multi",
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: {
        options: { a: "x", b: "y", c: "z", d: "w" },
        correct: ["a", "c"]
      }
    })
    expect(result._tag).toBe("mcq_multi")
    if (result._tag === "mcq_multi") {
      expect(result.correct).toEqual(["a", "c"])
    }
  })

  test("maps true_false row (payload present, no options)", () => {
    const result = rowToQuestion({
      ...baseRow,
      type: "true_false",
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: {
        statements: [
          { text: "Jakarta ibukota", answer: true },
          { text: "Bali ibukota", answer: false },
          { text: "Indonesia Asia", answer: true }
        ]
      }
    })
    expect(result._tag).toBe("true_false")
    if (result._tag === "true_false") {
      expect(result.statements).toHaveLength(3)
      expect(result.statements[0]?.answer).toBe(true)
    }
  })
})

describe("questionToRow", () => {
  test("mcq_single writes flat cols, payload null", () => {
    const result = questionToRow({
      _tag: "mcq_single",
      ...baseRow,
      figure: null,
      options: { a: "Jakarta", b: "Bandung", c: "Surabaya", d: "Medan" },
      correct: "a"
    })
    expect(result.type).toBe("mcq_single")
    expect(result.optionA).toBe("Jakarta")
    expect(result.correctAnswer).toBe("a")
    expect(result.payload).toBeNull()
  })

  test("mcq_single writes figure into payload without moving legacy option columns", () => {
    const result = questionToRow({
      _tag: "mcq_single",
      ...baseRow,
      figure: { type: "circle", radius: 7, label: "r = 7 cm" },
      options: { a: "154 cm²", b: "44 cm²", c: "22 cm²", d: "49 cm²" },
      correct: "a"
    })
    expect(result.optionA).toBe("154 cm²")
    expect(result.correctAnswer).toBe("a")
    expect(result.payload).toEqual({ figure: { type: "circle", radius: 7, label: "r = 7 cm" } })
  })

  test("mcq_multi writes payload, legacy cols null", () => {
    const result = questionToRow({
      _tag: "mcq_multi",
      ...baseRow,
      options: { a: "x", b: "y", c: "z", d: "w" },
      correct: ["a", "c"]
    })
    expect(result.type).toBe("mcq_multi")
    expect(result.optionA).toBeNull()
    expect(result.correctAnswer).toBeNull()
    expect(result.payload).toEqual({ options: { a: "x", b: "y", c: "z", d: "w" }, correct: ["a", "c"] })
  })

  test("true_false writes payload with statements, legacy cols null", () => {
    const result = questionToRow({
      _tag: "true_false",
      ...baseRow,
      statements: [
        { text: "p1", answer: true },
        { text: "p2", answer: false },
        { text: "p3", answer: true }
      ]
    })
    expect(result.type).toBe("true_false")
    expect(result.optionA).toBeNull()
    expect(result.payload).toEqual({
      statements: [{ text: "p1", answer: true }, { text: "p2", answer: false }, { text: "p3", answer: true }]
    })
  })
})

describe("mapQuestionRow", () => {
  const singleRow = (overrides: Record<string, unknown> = {}) => ({
    ...baseRow,
    type: "mcq_single",
    optionA: "Jakarta",
    optionB: "Bandung",
    optionC: "Surabaya",
    optionD: "Medan",
    correctAnswer: "a",
    payload: null,
    ...overrides
  })

  test("keeps a legitimate A key as a valid question", () => {
    const result = mapQuestionRow(singleRow())
    expect(result._tag).toBe("question")
    if (result._tag === "question") {
      expect(result.question._tag).toBe("mcq_single")
      if (result.question._tag === "mcq_single") expect(result.question.correct).toBe("a")
    }
  })

  test("flags a null single key instead of guessing A", () => {
    const result = mapQuestionRow(singleRow({ correctAnswer: null }))
    expect(result).toEqual({
      _tag: "invalid",
      invalid: { id: "q_1", number: 1, reason: "Kunci pilihan ganda tunggal tidak valid" }
    })
  })

  test("flags an invalid single letter", () => {
    const result = mapQuestionRow(singleRow({ correctAnswer: "e" }))
    expect(result._tag).toBe("invalid")
  })

  test("flags an empty multi key", () => {
    const result = mapQuestionRow({
      ...baseRow,
      type: "mcq_multi",
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: {
        options: { a: "x", b: "y", c: "z", d: "w" },
        correct: []
      }
    })
    expect(result).toEqual({
      _tag: "invalid",
      invalid: { id: "q_1", number: 1, reason: "Kunci pilihan ganda kompleks tidak valid" }
    })
  })

  test("flags a one-letter multi key", () => {
    const result = mapQuestionRow({
      ...baseRow,
      type: "mcq_multi",
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: {
        options: { a: "x", b: "y", c: "z", d: "w" },
        correct: ["a"]
      }
    })
    expect(result._tag).toBe("invalid")
  })

  test("flags missing true_false statements", () => {
    const result = mapQuestionRow({
      ...baseRow,
      type: "true_false",
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: {}
    })
    expect(result).toEqual({
      _tag: "invalid",
      invalid: { id: "q_1", number: 1, reason: "Kunci benar/salah tidak valid" }
    })
  })

  test("flags an unknown question type", () => {
    const result = mapQuestionRow(singleRow({ type: "essay" }))
    expect(result).toEqual({
      _tag: "invalid",
      invalid: { id: "q_1", number: 1, reason: "Jenis soal tidak dikenal" }
    })
  })

  test("keeps valid multi and true_false rows", () => {
    const multi = mapQuestionRow({
      ...baseRow,
      type: "mcq_multi",
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: {
        options: { a: "x", b: "y", c: "z", d: "w" },
        correct: ["a", "c"]
      }
    })
    const trueFalse = mapQuestionRow({
      ...baseRow,
      type: "true_false",
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: {
        statements: [
          { text: "p1", answer: true },
          { text: "p2", answer: false },
          { text: "p3", answer: true }
        ]
      }
    })
    expect(multi._tag).toBe("question")
    expect(trueFalse._tag).toBe("question")
  })
})
