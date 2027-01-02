import { Schema } from "effect"
import { QuestionIdSchema } from "./entities.js"
import { AnswerLetterSchema, MultiAnswerSchema } from "./primitives.js"

export const MIN_SHEET_QUESTIONS = 1
export const MAX_SHEET_QUESTIONS = 50

const FilledTextSchema = Schema.String.pipe(
  Schema.filter((value) => value.trim().length > 0, { message: () => "Wajib diisi" })
)

const FilledOptionsSchema = Schema.Struct({
  a: FilledTextSchema,
  b: FilledTextSchema,
  c: FilledTextSchema,
  d: FilledTextSchema
})

export const CreateQuestionInputSchema = Schema.Union(
  Schema.TaggedStruct("mcq_single", {
    text: FilledTextSchema,
    options: FilledOptionsSchema,
    correct: AnswerLetterSchema
  }),
  Schema.TaggedStruct("mcq_multi", {
    text: FilledTextSchema,
    options: FilledOptionsSchema,
    correct: MultiAnswerSchema
  }),
  Schema.TaggedStruct("true_false", {
    text: FilledTextSchema,
    statements: Schema.Array(Schema.Struct({ text: FilledTextSchema, answer: Schema.Boolean })).pipe(
      Schema.minItems(3),
      Schema.maxItems(4)
    )
  })
)
export type CreateQuestionInput = typeof CreateQuestionInputSchema.Type

export const ReorderQuestionsInputSchema = Schema.Struct({
  questionIds: Schema.Array(QuestionIdSchema).pipe(
    Schema.minItems(MIN_SHEET_QUESTIONS),
    Schema.filter((ids) => new Set(ids).size === ids.length, { message: () => "Urutan soal berisi id ganda" })
  )
})
export type ReorderQuestionsInput = typeof ReorderQuestionsInputSchema.Type
