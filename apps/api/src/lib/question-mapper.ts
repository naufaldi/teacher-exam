import {
  CognitiveLevelSchema,
  ExamIdSchema,
  type FigureSpec,
  FigureSpecSchema,
  type InvalidQuestion,
  type McqMultiQuestion,
  type McqSingleQuestion,
  QualityFindingSchema,
  type Question,
  QuestionIdSchema,
  QuestionSchema,
  QuestionTypeSchema,
  type SoalImage,
  SoalImageSchema,
  type TrueFalseQuestion
} from "@teacher-exam/shared"
import { Either, Match, Schema } from "effect"

// Type representing a DB row from the questions table
type QuestionRow = {
  id: string
  examId: string
  number: number
  text: string
  optionA: string | null
  optionB: string | null
  optionC: string | null
  optionD: string | null
  correctAnswer: string | null
  type: string
  payload: unknown
  topic: string | null
  difficulty: string | null
  status: string
  validationStatus: string | null
  validationReason: string | null
  createdAt: Date | string
}

type QuestionRowPayload = Record<string, unknown>

export function payloadObject(payload: unknown): Record<string, unknown> {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return {}
  return payload as QuestionRowPayload
}

function readGenerationFailed(payload: unknown): boolean | undefined {
  const flag = payloadObject(payload)["generationFailed"]
  return flag === true ? true : undefined
}

function readSourcePage(payload: unknown): number | undefined {
  const value = payloadObject(payload)["sourcePage"]
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : undefined
}

function decodePayloadFigure(payload: unknown): FigureSpec | null {
  const figure = payloadObject(payload)["figure"]
  if (figure === undefined || figure === null) return null
  const decoded = Schema.decodeUnknownEither(FigureSpecSchema)(figure)
  return Either.isRight(decoded) ? decoded.right : null
}

function decodePayloadImage(payload: unknown): SoalImage | null {
  const image = payloadObject(payload)["image"]
  if (image === undefined || image === null) return null
  const decoded = Schema.decodeUnknownEither(SoalImageSchema)(image)
  return Either.isRight(decoded) ? decoded.right : null
}

function commonFields(row: QuestionRow): Omit<McqSingleQuestion, "_tag" | "options" | "correct"> {
  const generationFailed = readGenerationFailed(row.payload)
  const sourcePage = readSourcePage(row.payload)
  const image = decodePayloadImage(row.payload)
  return {
    id: Schema.decodeSync(QuestionIdSchema)(row.id),
    examId: Schema.decodeSync(ExamIdSchema)(row.examId),
    number: row.number,
    text: row.text,
    topic: row.topic,
    difficulty: row.difficulty,
    status: row.status as McqSingleQuestion["status"],
    validationStatus: row.validationStatus as McqSingleQuestion["validationStatus"],
    validationReason: row.validationReason,
    ...(generationFailed === true ? { generationFailed: true } : {}),
    ...qualityMeta(payloadObject(row.payload)),
    ...(sourcePage !== undefined ? { sourcePage } : {}),
    figure: decodePayloadFigure(row.payload),
    ...(image !== null ? { image } : {}),
    createdAt: typeof row.createdAt === "string" ? row.createdAt : row.createdAt.toISOString()
  }
}

type QuestionRowWrite = {
  type: string
  optionA: string | null
  optionB: string | null
  optionC: string | null
  optionD: string | null
  correctAnswer: "a" | "b" | "c" | "d" | null
  payload: unknown
}

export function rowToQuestion(row: QuestionRow): Question {
  return Match.value(row.type).pipe(
    Match.when("mcq_single", () => {
      const q: McqSingleQuestion = {
        ...commonFields(row),
        _tag: "mcq_single",
        options: {
          a: row.optionA ?? "",
          b: row.optionB ?? "",
          c: row.optionC ?? "",
          d: row.optionD ?? ""
        },
        correct: (row.correctAnswer ?? "a") as McqSingleQuestion["correct"]
      }
      return q
    }),
    Match.when("mcq_multi", () => {
      const p = payloadObject(row.payload) as {
        options: { a: string; b: string; c: string; d: string }
        correct: Array<string>
      }
      const q: McqMultiQuestion = {
        ...commonFields(row),
        _tag: "mcq_multi",
        options: p.options,
        correct: p.correct as McqMultiQuestion["correct"]
      }
      return q
    }),
    Match.when("true_false", () => {
      const p = payloadObject(row.payload) as { statements: Array<{ text: string; answer: boolean }> }
      const q: TrueFalseQuestion = {
        ...commonFields(row),
        _tag: "true_false",
        statements: p.statements as TrueFalseQuestion["statements"]
      }
      return q
    }),
    Match.orElse(() => {
      // Unknown type — fall back to mcq_single shape to avoid runtime crash
      const q: McqSingleQuestion = {
        ...commonFields(row),
        _tag: "mcq_single",
        options: { a: "", b: "", c: "", d: "" } as McqSingleQuestion["options"],
        correct: "a"
      }
      return q
    })
  )
}

function isAnswerLetter(value: unknown): value is "a" | "b" | "c" | "d" {
  return value === "a" || value === "b" || value === "c" || value === "d"
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

function hasCompleteOptions(options: Record<string, unknown>): boolean {
  return isNonEmptyString(options["a"]) &&
    isNonEmptyString(options["b"]) &&
    isNonEmptyString(options["c"]) &&
    isNonEmptyString(options["d"])
}

function isValidMultiKey(value: unknown): value is Array<"a" | "b" | "c" | "d"> {
  return Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= 3 &&
    value.every(isAnswerLetter) &&
    new Set(value).size === value.length
}

function isValidTrueFalseStatements(value: unknown): value is Array<{ text: string; answer: boolean }> {
  return Array.isArray(value) &&
    value.length >= 3 &&
    value.length <= 4 &&
    value.every((statement) => {
      if (statement === null || typeof statement !== "object" || Array.isArray(statement)) return false
      const record = statement as Record<string, unknown>
      return isNonEmptyString(record["text"]) && typeof record["answer"] === "boolean"
    })
}

export type MappedQuestionRow =
  | { _tag: "question"; question: Question }
  | { _tag: "invalid"; invalid: InvalidQuestion }

function invalidQuestionRow(row: QuestionRow, reason: string): MappedQuestionRow {
  return {
    _tag: "invalid",
    invalid: {
      id: Schema.decodeSync(QuestionIdSchema)(row.id),
      number: row.number,
      reason
    }
  }
}

export function mapQuestionRow(row: QuestionRow): MappedQuestionRow {
  if (row.type === "mcq_single") {
    if (!isAnswerLetter(row.correctAnswer)) {
      return invalidQuestionRow(row, "Kunci pilihan ganda tunggal tidak valid")
    }
    if (!hasCompleteOptions({ a: row.optionA, b: row.optionB, c: row.optionC, d: row.optionD })) {
      return invalidQuestionRow(row, "Pilihan jawaban pilihan ganda tunggal tidak lengkap")
    }
  } else if (row.type === "mcq_multi") {
    const payload = payloadObject(row.payload)
    const options = payload["options"]
    if (options === null || typeof options !== "object" || Array.isArray(options)) {
      return invalidQuestionRow(row, "Pilihan jawaban pilihan ganda kompleks tidak lengkap")
    }
    if (!hasCompleteOptions(options as Record<string, unknown>)) {
      return invalidQuestionRow(row, "Pilihan jawaban pilihan ganda kompleks tidak lengkap")
    }
    if (!isValidMultiKey(payload["correct"])) {
      return invalidQuestionRow(row, "Kunci pilihan ganda kompleks tidak valid")
    }
  } else if (row.type === "true_false") {
    const payload = payloadObject(row.payload)
    if (!isValidTrueFalseStatements(payload["statements"])) {
      return invalidQuestionRow(row, "Kunci benar/salah tidak valid")
    }
  } else {
    return invalidQuestionRow(row, "Jenis soal tidak dikenal")
  }

  const question = rowToQuestion(row)
  const decoded = Schema.decodeUnknownEither(QuestionSchema)(question)
  if (Either.isLeft(decoded)) {
    return invalidQuestionRow(row, "Data soal tidak lengkap")
  }
  return { _tag: "question", question: decoded.right }
}

const QualityMetaSchema = Schema.Struct({
  intendedType: Schema.optional(QuestionTypeSchema),
  cognitiveLevel: Schema.optional(CognitiveLevelSchema),
  qualityFindings: Schema.optional(Schema.Array(QualityFindingSchema))
})

function qualityMeta(source: Record<string, unknown>): typeof QualityMetaSchema.Type {
  const present = Object.fromEntries(
    ["intendedType", "cognitiveLevel", "qualityFindings"]
      .filter((key) => source[key] !== undefined)
      .map((key) => [key, source[key]])
  )
  const decoded = Schema.decodeUnknownEither(QualityMetaSchema)(present)
  return Either.isRight(decoded) ? decoded.right : {}
}

function payloadWithFigure(payload: QuestionRowPayload | null, q: Question): QuestionRowPayload | null {
  const base: QuestionRowPayload = { ...(payload ?? {}) }
  if (q.generationFailed === true) base["generationFailed"] = true
  if (q.figure) base["figure"] = q.figure
  if (q.sourcePage !== undefined) base["sourcePage"] = q.sourcePage
  if (q.image) base["image"] = q.image
  Object.assign(base, qualityMeta(q))
  if (Object.keys(base).length === 0) return payload
  return base
}

export function questionToRow(q: Question): QuestionRowWrite {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (x) => ({
      type: "mcq_single" as const,
      optionA: x.options.a,
      optionB: x.options.b,
      optionC: x.options.c,
      optionD: x.options.d,
      correctAnswer: x.correct,
      payload: payloadWithFigure(null, x)
    })),
    Match.tag("mcq_multi", (x) => ({
      type: "mcq_multi" as const,
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: payloadWithFigure({ options: x.options, correct: x.correct }, x)
    })),
    Match.tag("true_false", (x) => ({
      type: "true_false" as const,
      optionA: null,
      optionB: null,
      optionC: null,
      optionD: null,
      correctAnswer: null,
      payload: payloadWithFigure({ statements: x.statements }, x)
    })),
    Match.exhaustive
  )
}
