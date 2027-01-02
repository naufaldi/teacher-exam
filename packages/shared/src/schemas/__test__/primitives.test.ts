import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  AcademicYearSchema,
  AnswerLetterSchema,
  CurriculumAvailabilitySchema,
  ExamSubjectSchema,
  GradeSchema,
  MultiAnswerSchema,
  PhaseSchema,
  QuestionTypeSchema,
  SemesterSchema,
  SUBJECT_LABEL
} from "../primitives.js"

const accepts = (schema: Schema.Schema.AnyNoContext, input: unknown) =>
  Either.isRight(Schema.decodeUnknownEither(schema)(input))

describe("primitive schemas", () => {
  it("labels every supported subject", () => {
    expect(ExamSubjectSchema.literals).toEqual(Object.keys(SUBJECT_LABEL))
    expect(SUBJECT_LABEL).toEqual({
      bahasa_indonesia: "Bahasa Indonesia",
      pendidikan_pancasila: "Pendidikan Pancasila",
      ipas: "IPAS",
      bahasa_inggris: "Bahasa Inggris",
      matematika: "Matematika"
    })
  })

  it.each<[string, Schema.Schema.AnyNoContext, Array<unknown>, Array<unknown>]>([
    ["grade", GradeSchema, [1, 2, 3, 4, 5, 6], [0, 7, "1"]],
    ["phase", PhaseSchema, ["A", "B", "C"], ["D", "a"]],
    ["semester", SemesterSchema, ["ganjil", "genap"], ["tengah"]],
    ["curriculum availability", CurriculumAvailabilitySchema, ["ready"], ["archived"]],
    ["answer letter", AnswerLetterSchema, ["a", "b", "c", "d"], ["e", "A"]],
    ["question type", QuestionTypeSchema, ["mcq_single", "mcq_multi", "true_false"], ["essay", "mcq_Single"]],
    [
      "multi answer",
      MultiAnswerSchema,
      [["a", "b"], ["a", "b", "c"]],
      [[], ["a"], ["a", "a"], ["a", "e"], ["a", "b", "c", "d"]]
    ],
    ["academic year", AcademicYearSchema, ["2025/2026", " 2025/2026 "], [
      "2025/2027",
      "2025-2026",
      "2025/26",
      "abcd/efgh",
      " "
    ]]
  ])("%s accepts only its allowed values", (_name, schema, valid, invalid) => {
    expect(valid.filter((value) => !accepts(schema, value))).toEqual([])
    expect(invalid.filter((value) => accepts(schema, value))).toEqual([])
  })
})
