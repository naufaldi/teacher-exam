import { Schema } from "effect"
import { PdfUploadIdSchema, TemplateIdSchema, UserIdSchema } from "./entities.js"
import { SourceModeSchema } from "./pdf-upload.js"
import { ExamDifficultySchema, ExamSubjectSchema, ExamTypeSchema, GradeSchema, ReviewModeSchema } from "./primitives.js"

const TemplateConfigFields = {
  sourceMode: Schema.optional(SourceModeSchema),
  subject: Schema.optional(ExamSubjectSchema),
  subjectLabel: Schema.optional(Schema.NonEmptyString),
  freeTopic: Schema.optional(Schema.String.pipe(Schema.maxLength(500))),
  pdfUploadId: Schema.optional(PdfUploadIdSchema),
  grade: GradeSchema,
  difficulty: ExamDifficultySchema,
  topics: Schema.Array(Schema.NonEmptyString).pipe(Schema.minItems(1), Schema.maxItems(8)),
  reviewMode: ReviewModeSchema,
  examType: Schema.optional(ExamTypeSchema),
  classContext: Schema.optional(Schema.String.pipe(Schema.maxLength(4000))),
  exampleQuestions: Schema.optional(Schema.String.pipe(Schema.maxLength(8000))),
  totalSoal: Schema.optional(Schema.Int.pipe(Schema.between(5, 50))),
  composition: Schema.optional(
    Schema.Struct({
      mcqSingle: Schema.Int.pipe(Schema.greaterThanOrEqualTo(0)),
      mcqMulti: Schema.Int.pipe(Schema.greaterThanOrEqualTo(0)),
      trueFalse: Schema.Int.pipe(Schema.greaterThanOrEqualTo(0))
    })
  )
}

const hasSubject = (config: {
  readonly sourceMode?: string | undefined
  readonly subject?: string | undefined
  readonly subjectLabel?: string | undefined
}) =>
  (config.sourceMode === "pdf_guru" ? config.subjectLabel : config.subject) !== undefined ||
  "Pilih mata pelajaran."

export const TemplateConfigSchema = Schema.Struct(TemplateConfigFields).pipe(
  Schema.filter((config) => hasSubject(config))
)
export type TemplateConfig = typeof TemplateConfigSchema.Type

export const ExamTemplateSchema = Schema.Struct({
  id: TemplateIdSchema,
  userId: UserIdSchema,
  name: Schema.NonEmptyString,
  description: Schema.NullOr(Schema.String),
  config: TemplateConfigSchema,
  usageCount: Schema.Int,
  createdAt: Schema.String,
  updatedAt: Schema.String
})
export type ExamTemplate = typeof ExamTemplateSchema.Type

export const CreateTemplateInputSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  description: Schema.optional(Schema.String),
  config: TemplateConfigSchema
})
export type CreateTemplateInput = typeof CreateTemplateInputSchema.Type

export const UpdateTemplateInputSchema = Schema.Struct({
  name: Schema.optional(Schema.NonEmptyString),
  description: Schema.optional(Schema.NullOr(Schema.String)),
  config: Schema.optional(TemplateConfigSchema)
})
export type UpdateTemplateInput = typeof UpdateTemplateInputSchema.Type

export const TemplateApplyResponseSchema = Schema.Struct({
  ...TemplateConfigFields,
  templateId: TemplateIdSchema
}).pipe(Schema.filter((config) => hasSubject(config)))
export type TemplateApplyResponse = typeof TemplateApplyResponseSchema.Type

export type TemplateListResponse = ReadonlyArray<ExamTemplate>

/** Generate settings recovered from one of the teacher's own sheets. */
export const ExamGenerateConfigSchema = Schema.Struct({
  ...TemplateConfigFields,
  title: Schema.String,
  sourceMode: SourceModeSchema,
  topics: Schema.Array(Schema.String)
})
export type ExamGenerateConfig = typeof ExamGenerateConfigSchema.Type
