import { Either, Schema } from "effect"
import { describe, expect, it, test } from "vitest"
import { ExamSchema, ExamWithQuestionsSchema, GeneratedQuestionSchema, QuestionSchema } from "../entities.js"

const baseQuestion = {
  id: "q_1",
  examId: "e_1",
  number: 1,
  text: "Apa ibukota Indonesia?",
  topic: "Geografi",
  difficulty: "mudah",
  status: "accepted",
  validationStatus: null,
  validationReason: null,
  createdAt: "2024-01-01"
}

describe("QuestionSchema — mcq_single", () => {
  test("decodes valid mcq_single", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "mcq_single",
      figure: null,
      options: { a: "Jakarta", b: "Bandung", c: "Surabaya", d: "Medan" },
      correct: "a"
    })
    expect(Either.isRight(result)).toBe(true)
  })

  test("keeps the source page on a decoded soal", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "mcq_single",
      sourcePage: 4,
      options: { a: "Jakarta", b: "Bandung", c: "Surabaya", d: "Medan" },
      correct: "a"
    })
    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.sourcePage).toBe(4)
    }
  })

  test("decodes valid mcq_single with a geometry figure", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "mcq_single",
      figure: { type: "circle", radius: 7, label: "r = 7 cm" },
      options: { a: "154 cm²", b: "44 cm²", c: "22 cm²", d: "49 cm²" },
      correct: "a"
    })
    expect(Either.isRight(result)).toBe(true)
  })
  test("rejects correct letter \"e\"", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "mcq_single",
      options: { a: "x", b: "y", c: "z", d: "w" },
      correct: "e"
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("QuestionSchema — mcq_multi", () => {
  test("decodes valid mcq_multi", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "mcq_multi",
      options: { a: "Jakarta", b: "Bandung", c: "Surabaya", d: "Medan" },
      correct: ["a", "c"]
    })
    expect(Either.isRight(result)).toBe(true)
  })
  test("rejects single-item correct array", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "mcq_multi",
      options: { a: "x", b: "y", c: "z", d: "w" },
      correct: ["a"]
    })
    expect(Either.isLeft(result)).toBe(true)
  })
  test("rejects correct: ['a','a'] (duplicate letters)", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "mcq_multi",
      options: { a: "x", b: "y", c: "z", d: "w" },
      correct: ["a", "a"]
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("QuestionSchema — true_false", () => {
  test("decodes valid true_false with 3 statements", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "true_false",
      statements: [
        { text: "Jakarta adalah ibukota", answer: true },
        { text: "Bali adalah ibukota", answer: false },
        { text: "Indonesia di Asia", answer: true }
      ]
    })
    expect(Either.isRight(result)).toBe(true)
  })
  test("rejects fewer than 3 statements", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "true_false",
      statements: [{ text: "x", answer: true }, { text: "y", answer: false }]
    })
    expect(Either.isLeft(result)).toBe(true)
  })
  test("rejects 5 statements (above max 4)", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "true_false",
      statements: [
        { text: "p1", answer: true },
        { text: "p2", answer: false },
        { text: "p3", answer: true },
        { text: "p4", answer: false },
        { text: "p5", answer: true }
      ]
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("GeneratedQuestionSchema — mcq_single", () => {
  test("decodes valid ai mcq_single", () => {
    const result = Schema.decodeUnknownEither(GeneratedQuestionSchema)({
      _tag: "mcq_single",
      number: 1,
      text: "Soal?",
      option_a: "A",
      option_b: "B",
      option_c: "C",
      option_d: "D",
      correct_answer: "b",
      topic: "Geografi",
      difficulty: "mudah"
    })
    expect(Either.isRight(result)).toBe(true)
  })

  test("keeps raw invalid ai figure for route-level downgrade", () => {
    const result = Schema.decodeUnknownEither(GeneratedQuestionSchema)({
      _tag: "mcq_single",
      number: 1,
      text: "Soal?",
      option_a: "A",
      option_b: "B",
      option_c: "C",
      option_d: "D",
      correct_answer: "b",
      topic: "Bangun Datar",
      difficulty: "mudah",
      figure: { type: "pentagon", side: 5 }
    })
    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.figure).toEqual({ type: "pentagon", side: 5 })
    }
  })
})

describe("GeneratedQuestionSchema — mcq_multi", () => {
  test("decodes valid ai mcq_multi", () => {
    const result = Schema.decodeUnknownEither(GeneratedQuestionSchema)({
      _tag: "mcq_multi",
      number: 2,
      text: "Soal multi?",
      option_a: "A",
      option_b: "B",
      option_c: "C",
      option_d: "D",
      correct_answers: ["a", "c"],
      topic: "Sains",
      difficulty: "sedang"
    })
    expect(Either.isRight(result)).toBe(true)
  })
})

describe("GeneratedQuestionSchema — true_false", () => {
  test("decodes valid ai true_false", () => {
    const result = Schema.decodeUnknownEither(GeneratedQuestionSchema)({
      _tag: "true_false",
      number: 3,
      text: "Pernyataan berikut?",
      topic: "IPS",
      difficulty: "sulit",
      statements: [{ text: "p1", answer: "B" }, { text: "p2", answer: "S" }, { text: "p3", answer: "B" }]
    })
    expect(Either.isRight(result)).toBe(true)
  })
  test("rejects true_false with boolean answer (B/S strings required for wire shape)", () => {
    const result = Schema.decodeUnknownEither(GeneratedQuestionSchema)({
      _tag: "true_false",
      number: 3,
      text: "x",
      topic: "IPS",
      difficulty: "sulit",
      statements: [{ text: "p1", answer: true }, { text: "p2", answer: false }, { text: "p3", answer: true }]
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("QuestionSchema — unknown _tag", () => {
  test("rejects unknown _tag 'short_answer'", () => {
    const result = Schema.decodeUnknownEither(QuestionSchema)({
      ...baseQuestion,
      _tag: "short_answer"
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

const VALID_EXAM = {
  id: "exam-1",
  userId: "user-1",
  title: "Test Exam",
  subject: "bahasa_indonesia",
  subjectLabel: null,
  grade: 6,
  difficulty: "campuran",
  topics: ["Teks Narasi", "Puisi"],
  reviewMode: "fast",
  status: "draft",
  schoolName: null,
  academicYear: null,
  semester: null,
  examType: "formatif",
  examDate: null,
  durationMinutes: null,
  instructions: null,
  classContext: null,
  discussionMd: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
} as const

describe("ExamSchema public-bank redaction", () => {
  it("accepts an exam payload without userId", () => {
    const withoutOwner = {
      id: VALID_EXAM.id,
      title: VALID_EXAM.title,
      subject: VALID_EXAM.subject,
      subjectLabel: VALID_EXAM.subjectLabel,
      grade: VALID_EXAM.grade,
      difficulty: VALID_EXAM.difficulty,
      topics: VALID_EXAM.topics,
      reviewMode: VALID_EXAM.reviewMode,
      status: VALID_EXAM.status,
      schoolName: VALID_EXAM.schoolName,
      academicYear: VALID_EXAM.academicYear,
      semester: VALID_EXAM.semester,
      examType: VALID_EXAM.examType,
      examDate: VALID_EXAM.examDate,
      durationMinutes: VALID_EXAM.durationMinutes,
      instructions: VALID_EXAM.instructions,
      classContext: VALID_EXAM.classContext,
      discussionMd: VALID_EXAM.discussionMd,
      createdAt: VALID_EXAM.createdAt,
      updatedAt: VALID_EXAM.updatedAt
    }
    const result = Schema.decodeUnknownEither(ExamSchema)(withoutOwner)
    expect(Either.isRight(result)).toBe(true)
  })

  it("rejects discussionMd longer than 100000 characters", () => {
    const result = Schema.decodeUnknownEither(ExamSchema)({
      ...VALID_EXAM,
      discussionMd: "x".repeat(100001)
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("ExamSchema.topics", () => {
  it("decodes topics as string array", () => {
    const result = Schema.decodeUnknownEither(ExamSchema)(VALID_EXAM)
    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.topics).toEqual(["Teks Narasi", "Puisi"])
    }
  })

  it("rejects exam without topics array", () => {
    const bad = { ...VALID_EXAM, topics: undefined }
    const result = Schema.decodeUnknownEither(ExamSchema)(bad)
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("ExamSchema.semester", () => {
  it("decodes null semester", () => {
    const result = Schema.decodeUnknownEither(ExamSchema)(VALID_EXAM)
    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.semester).toBeNull()
    }
  })

  it("decodes ganjil and genap", () => {
    for (const semester of ["ganjil", "genap"] as const) {
      const result = Schema.decodeUnknownEither(ExamSchema)({ ...VALID_EXAM, semester })
      expect(Either.isRight(result)).toBe(true)
      if (Either.isRight(result)) {
        expect(result.right.semester).toBe(semester)
      }
    }
  })

  it("rejects invalid semester", () => {
    const result = Schema.decodeUnknownEither(ExamSchema)({ ...VALID_EXAM, semester: "tengah" })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("ExamWithQuestionsSchema invalidQuestions", () => {
  it("round-trips invalid question descriptors beside valid questions", () => {
    const exam = {
      ...VALID_EXAM,
      questions: [
        {
          ...baseQuestion,
          _tag: "mcq_single",
          options: { a: "A", b: "B", c: "C", d: "D" },
          correct: "a"
        }
      ],
      invalidQuestions: [
        { id: "q_2", number: 2, reason: "Kunci pilihan ganda kompleks tidak valid" }
      ]
    }
    const decoded = Schema.decodeUnknownEither(ExamWithQuestionsSchema)(exam)
    expect(Either.isRight(decoded)).toBe(true)
    if (Either.isRight(decoded)) {
      const encoded = Schema.encodeSync(ExamWithQuestionsSchema)(decoded.right)
      const roundTripped = Schema.decodeUnknownEither(ExamWithQuestionsSchema)(encoded)
      expect(Either.isRight(roundTripped)).toBe(true)
      if (Either.isRight(roundTripped)) {
        expect(roundTripped.right.questions).toHaveLength(1)
        expect(roundTripped.right.invalidQuestions).toEqual([
          { id: "q_2", number: 2, reason: "Kunci pilihan ganda kompleks tidak valid" }
        ])
      }
    }
  })
})
