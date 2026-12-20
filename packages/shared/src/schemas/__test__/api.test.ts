import { Either, Schema } from "effect"
import { describe, expect, it, test } from "vitest"
import { CurriculumCatalogResponseSchema, GenerateExamInputSchema, UpdateExamInputSchema } from "../api.js"

const VALID_BASE = {
  subject: "bahasa_indonesia",
  grade: 6,
  difficulty: "campuran",
  topics: ["Teks Narasi"],
  reviewMode: "fast"
} as const

describe("GenerateExamInputSchema.topics", () => {
  it("accepts ready lower elementary grades for generate", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      grade: 1
    })
    expect(Either.isRight(result)).toBe(true)
  })

  it("accepts 1 topic", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(VALID_BASE)
    expect(Either.isRight(result)).toBe(true)
  })

  it("accepts up to 8 topics", () => {
    const input = { ...VALID_BASE, topics: ["A", "B", "C", "D", "E", "F", "G", "H"] }
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(input)
    expect(Either.isRight(result)).toBe(true)
  })

  it("rejects empty topics array", () => {
    const input = { ...VALID_BASE, topics: [] }
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(input)
    expect(Either.isLeft(result)).toBe(true)
  })

  it("rejects more than 8 topics", () => {
    const input = { ...VALID_BASE, topics: ["A", "B", "C", "D", "E", "F", "G", "H", "I"] }
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(input)
    expect(Either.isLeft(result)).toBe(true)
  })

  it("rejects empty string topics", () => {
    const input = { ...VALID_BASE, topics: ["Valid", ""] }
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(input)
    expect(Either.isLeft(result)).toBe(true)
  })

  it("rejects missing topics field", () => {
    const input = { ...VALID_BASE, topics: undefined }
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(input)
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("GenerateExamInputSchema — totalSoal", () => {
  test("accepts valid totalSoal=20", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      totalSoal: 20
    })
    expect(Either.isRight(result)).toBe(true)
  })

  test("accepts valid totalSoal=50 (max)", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      totalSoal: 50
    })
    expect(Either.isRight(result)).toBe(true)
  })

  test("accepts valid totalSoal=5 (min)", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      totalSoal: 5
    })
    expect(Either.isRight(result)).toBe(true)
  })

  test("rejects totalSoal=4 (below min)", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      totalSoal: 4
    })
    expect(Either.isLeft(result)).toBe(true)
  })

  test("rejects totalSoal=51 (above max)", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      totalSoal: 51
    })
    expect(Either.isLeft(result)).toBe(true)
  })

  test("accepts input without totalSoal (optional)", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(VALID_BASE)
    expect(Either.isRight(result)).toBe(true)
  })

  test("rejects non-integer totalSoal", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      totalSoal: 20.5
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("GenerateExamInputSchema — composition", () => {
  test("accepts valid composition", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      composition: { mcqSingle: 15, mcqMulti: 5, trueFalse: 5 }
    })
    expect(Either.isRight(result)).toBe(true)
  })

  test("accepts input without composition", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)(VALID_BASE)
    expect(Either.isRight(result)).toBe(true)
  })

  test("rejects negative mcqSingle", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      composition: { mcqSingle: -1, mcqMulti: 5, trueFalse: 5 }
    })
    expect(Either.isLeft(result)).toBe(true)
  })

  test("rejects composition with string values", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      composition: { mcqSingle: "fifteen", mcqMulti: 5, trueFalse: 5 }
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("CurriculumCatalogResponseSchema", () => {
  it("decodes subject catalog rows with grade availability", () => {
    const result = Schema.decodeUnknownEither(CurriculumCatalogResponseSchema)([
      {
        key: "bahasa_indonesia",
        label: "Bahasa Indonesia",
        family: "bahasa",
        optional: false,
        grades: [
          { grade: 5, phase: "C", availability: "ready" },
          { grade: 6, phase: "C", availability: "ready" }
        ]
      }
    ])

    expect(Either.isRight(result)).toBe(true)
  })

  it("rejects invalid curriculum availability in catalog rows", () => {
    const result = Schema.decodeUnknownEither(CurriculumCatalogResponseSchema)([
      {
        key: "matematika",
        label: "Matematika",
        family: "matematika",
        optional: false,
        grades: [{ grade: 5, phase: "C", availability: "pending_pdf" }]
      }
    ])

    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("GenerateExamInputSchema prompt field bounds", () => {
  it("rejects classContext longer than 4000 characters", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      classContext: "x".repeat(4001)
    })
    expect(Either.isLeft(result)).toBe(true)
  })

  it("rejects exampleQuestions longer than 8000 characters", () => {
    const result = Schema.decodeUnknownEither(GenerateExamInputSchema)({
      ...VALID_BASE,
      exampleQuestions: "x".repeat(8001)
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("UpdateExamInputSchema examDate", () => {
  it("stores 12 Oktober 2026 as 2026-10-12", () => {
    const decoded = Schema.decodeUnknownEither(UpdateExamInputSchema)({
      examDate: "12 Oktober 2026"
    })
    expect(Either.isRight(decoded)).toBe(true)
    if (Either.isRight(decoded)) {
      expect(decoded.right.examDate).toBe("2026-10-12")
    }
  })

  it("keeps an ISO calendar date and drops a timestamp time", () => {
    const decoded = Schema.decodeUnknownEither(UpdateExamInputSchema)({
      examDate: "2026-10-12T00:00:00.000Z"
    })
    expect(Either.isRight(decoded)).toBe(true)
    if (Either.isRight(decoded)) {
      expect(decoded.right.examDate).toBe("2026-10-12")
    }
  })
})
