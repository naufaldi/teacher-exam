import { Schema } from "effect"
import { DISCUSSION_MAX_CHARS } from "./discussion.js"
import { FigureSpecSchema } from "./figures.js"
import {
  AnswerLetterSchema,
  CognitiveLevelSchema,
  ExamDifficultySchema,
  ExamStatusSchema,
  ExamSubjectSchema,
  type ExamType,
  GradeSchema,
  MultiAnswerSchema,
  QualityFindingCodeSchema,
  QuestionDifficultySchema,
  QuestionStatusSchema,
  QuestionTypeSchema,
  ReviewModeSchema,
  SemesterSchema,
  ValidationStatusSchema
} from "./primitives.js"
import { SoalImageSchema } from "./soal-image.js"

// ── Branded IDs ────────────────────────────────────────────
export const UserIdSchema = Schema.String.pipe(Schema.brand("UserId"))
export type UserId = typeof UserIdSchema.Type

export const ExamIdSchema = Schema.String.pipe(Schema.brand("ExamId"))
export type ExamId = typeof ExamIdSchema.Type

export const QuestionIdSchema = Schema.String.pipe(Schema.brand("QuestionId"))
export type QuestionId = typeof QuestionIdSchema.Type

export const PdfUploadIdSchema = Schema.String.pipe(Schema.brand("PdfUploadId"))
export type PdfUploadId = typeof PdfUploadIdSchema.Type

export const TemplateIdSchema = Schema.String.pipe(Schema.brand("TemplateId"))
export type TemplateId = typeof TemplateIdSchema.Type

export const brandUserId = (id: string): UserId => Schema.decodeSync(UserIdSchema)(id)
export const brandExamId = (id: string): ExamId => Schema.decodeSync(ExamIdSchema)(id)
export const brandQuestionId = (id: string): QuestionId => Schema.decodeSync(QuestionIdSchema)(id)
export const brandPdfUploadId = (id: string): PdfUploadId => Schema.decodeSync(PdfUploadIdSchema)(id)
export const brandTemplateId = (id: string): TemplateId => Schema.decodeSync(TemplateIdSchema)(id)

// ── User profile ───────────────────────────────────────────
export const SCHOOL_ADDRESS_MAX = 200
export const SCHOOL_LOGO_MAX_CHARS = 120 * 1024
export const BLANK_SCHOOL_NAME = "SD Negeri ___________"

export const SchoolAddressSchema = Schema.String.pipe(
  Schema.maxLength(SCHOOL_ADDRESS_MAX),
  Schema.pattern(/^[^\r\n]*$/)
)

export const SchoolLogoDataUrlSchema = Schema.String.pipe(
  Schema.maxLength(SCHOOL_LOGO_MAX_CHARS),
  Schema.pattern(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/)
)

export const SchoolKopSchema = Schema.Struct({
  name: Schema.String,
  address: Schema.String,
  logoDataUrl: Schema.NullOr(Schema.String)
})
export type SchoolKop = typeof SchoolKopSchema.Type

export function resolveHeaderKop(input: {
  readonly schoolName: string | null
  readonly kop: unknown
}): SchoolKop {
  const decoded = Schema.decodeUnknownEither(SchoolKopSchema)(input.kop)
  const attached = decoded._tag === "Right" ? decoded.right : null
  const fallback = input.schoolName?.trim() || BLANK_SCHOOL_NAME
  if (attached === null) {
    return { name: fallback, address: "", logoDataUrl: null }
  }
  const logo = Schema.decodeUnknownEither(SchoolLogoDataUrlSchema)(attached.logoDataUrl ?? "")
  return {
    name: attached.name.trim() || fallback,
    address: attached.address.trim(),
    logoDataUrl: logo._tag === "Right" ? logo.right : null
  }
}

export const UserProfileSchema = Schema.Struct({
  id: UserIdSchema,
  email: Schema.String,
  name: Schema.String,
  username: Schema.String,
  image: Schema.NullOr(Schema.String),
  school: Schema.NullOr(Schema.String),
  schoolAddress: Schema.optional(Schema.NullOr(Schema.String)),
  schoolLogo: Schema.optional(Schema.NullOr(Schema.String)),
  gradesTaught: Schema.NullOr(Schema.Array(GradeSchema)),
  subjectsTaught: Schema.NullOr(Schema.Array(ExamSubjectSchema)),
  profileCompleted: Schema.Boolean,
  locale: Schema.String,
  timezone: Schema.String
})
export type UserProfile = typeof UserProfileSchema.Type

// ── Question ───────────────────────────────────────────────

const Options4Schema = Schema.Struct({
  a: Schema.NonEmptyString,
  b: Schema.NonEmptyString,
  c: Schema.NonEmptyString,
  d: Schema.NonEmptyString
})

export const QualityFindingSchema = Schema.Struct({
  code: QualityFindingCodeSchema,
  message: Schema.NonEmptyString
})
export type QualityFinding = typeof QualityFindingSchema.Type

const QuestionCommonFields = {
  id: QuestionIdSchema,
  examId: ExamIdSchema,
  number: Schema.Int,
  text: Schema.NonEmptyString,
  topic: Schema.NullOr(Schema.String),
  difficulty: Schema.NullOr(Schema.String),
  status: QuestionStatusSchema,
  validationStatus: Schema.NullOr(ValidationStatusSchema),
  validationReason: Schema.NullOr(Schema.String),
  /** True when bulk generate could not produce this soal; guru should use Regenerate. */
  generationFailed: Schema.optional(Schema.Boolean),
  intendedType: Schema.optional(QuestionTypeSchema),
  cognitiveLevel: Schema.optional(CognitiveLevelSchema),
  qualityFindings: Schema.optional(Schema.Array(QualityFindingSchema)),
  sourcePage: Schema.optional(Schema.Int.pipe(Schema.between(1, 10_000))),
  figure: Schema.optional(Schema.NullOr(FigureSpecSchema)),
  image: Schema.optional(Schema.NullOr(SoalImageSchema)),
  createdAt: Schema.String
} as const

export const McqSingleQuestionSchema = Schema.TaggedStruct("mcq_single", {
  ...QuestionCommonFields,
  options: Options4Schema,
  correct: AnswerLetterSchema
})
export type McqSingleQuestion = typeof McqSingleQuestionSchema.Type

export const McqMultiQuestionSchema = Schema.TaggedStruct("mcq_multi", {
  ...QuestionCommonFields,
  options: Options4Schema,
  correct: MultiAnswerSchema
})
export type McqMultiQuestion = typeof McqMultiQuestionSchema.Type

export const TrueFalseQuestionSchema = Schema.TaggedStruct("true_false", {
  ...QuestionCommonFields,
  statements: Schema.Array(
    Schema.Struct({ text: Schema.NonEmptyString, answer: Schema.Boolean })
  ).pipe(Schema.minItems(3), Schema.maxItems(4))
})
export type TrueFalseQuestion = typeof TrueFalseQuestionSchema.Type

export const QuestionSchema = Schema.Union(
  McqSingleQuestionSchema,
  McqMultiQuestionSchema,
  TrueFalseQuestionSchema
)
export type Question = typeof QuestionSchema.Type

export const InvalidQuestionSchema = Schema.Struct({
  id: QuestionIdSchema,
  number: Schema.Int,
  reason: Schema.NonEmptyString
})
export type InvalidQuestion = typeof InvalidQuestionSchema.Type

// ── Exam (without questions) ───────────────────────────────
const ExamContentFields = {
  title: Schema.String,
  subject: Schema.NullOr(ExamSubjectSchema),
  subjectLabel: Schema.NullOr(Schema.String),
  grade: Schema.Int,
  difficulty: ExamDifficultySchema,
  topics: Schema.Array(Schema.String),
  reviewMode: ReviewModeSchema,
  status: ExamStatusSchema,
  schoolName: Schema.NullOr(Schema.String),
  academicYear: Schema.NullOr(Schema.String),
  semester: Schema.NullOr(SemesterSchema),
  examType: Schema.String,
  examDate: Schema.NullOr(Schema.String),
  durationMinutes: Schema.NullOr(Schema.Int),
  instructions: Schema.NullOr(Schema.String),
  classContext: Schema.NullOr(Schema.String.pipe(Schema.maxLength(4000))),
  discussionMd: Schema.NullOr(Schema.String.pipe(Schema.maxLength(DISCUSSION_MAX_CHARS)))
} as const

export const ExamSchema = Schema.Struct({
  id: ExamIdSchema,
  userId: Schema.optional(UserIdSchema),
  ...ExamContentFields,
  discussionMd: Schema.optional(ExamContentFields.discussionMd),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  bankedAt: Schema.optional(Schema.NullOr(Schema.String)),
  publishedAt: Schema.optional(Schema.NullOr(Schema.String)),
  questionCount: Schema.optional(Schema.Int),
  /** True when questions changed after the pembahasan was written. */
  discussionStale: Schema.optional(Schema.Boolean)
})
export type Exam = typeof ExamSchema.Type

export const ExamListItemSchema = ExamSchema.pipe(Schema.omit("discussionMd"))
export type ExamListItem = typeof ExamListItemSchema.Type

// ── Exam with questions (detail view) ─────────────────────
export const ExamWithQuestionsSchema = Schema.Struct({
  ...ExamSchema.fields,
  discussionMd: ExamContentFields.discussionMd,
  questions: Schema.Array(QuestionSchema),
  /** Questions whose stored key is malformed; excluded from auto-grading and flagged. */
  invalidQuestions: Schema.optional(Schema.Array(InvalidQuestionSchema)),
  /** Set when bulk generate salvaged partial output; some numbers need regen. */
  generationIncomplete: Schema.optional(Schema.Boolean),
  failedQuestionNumbers: Schema.optional(Schema.Array(Schema.Int))
})
export type ExamWithQuestions = typeof ExamWithQuestionsSchema.Type

export const ExamDetailUrlParamsSchema = Schema.Struct({
  includeInvalid: Schema.optional(Schema.Literal("true"))
})
export type ExamDetailUrlParams = typeof ExamDetailUrlParamsSchema.Type

export const ExamPatchUrlParamsSchema = Schema.Struct({
  excludeQuestions: Schema.optional(Schema.Literal("true"))
})
export type ExamPatchUrlParams = typeof ExamPatchUrlParamsSchema.Type

export const PublicExamSchema = Schema.Struct({
  id: ExamIdSchema,
  ...ExamContentFields,
  publishedAt: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String
})
export type PublicExam = typeof PublicExamSchema.Type

export const PublicExamWithQuestionsSchema = Schema.Struct({
  ...PublicExamSchema.fields,
  questions: Schema.Array(QuestionSchema)
})
export type PublicExamWithQuestions = typeof PublicExamWithQuestionsSchema.Type

// ── PDF Upload ─────────────────────────────────────────────
export const PdfUploadSchema = Schema.Struct({
  id: PdfUploadIdSchema,
  userId: UserIdSchema,
  examId: Schema.NullOr(ExamIdSchema),
  fileName: Schema.String,
  fileSize: Schema.Int,
  extractedText: Schema.NullOr(Schema.String),
  uploadedAt: Schema.String,
  expiresAt: Schema.String
})
export type PdfUpload = typeof PdfUploadSchema.Type

// ── AI-generated question (from Claude response) ───────────

const GeneratedBaseFields = {
  number: Schema.Int,
  text: Schema.NonEmptyString,
  topic: Schema.String,
  difficulty: QuestionDifficultySchema,
  cognitive_level: Schema.optional(CognitiveLevelSchema),
  figure: Schema.optional(Schema.Unknown)
} as const

const GeneratedMcqCommonFields = {
  ...GeneratedBaseFields,
  option_a: Schema.NonEmptyString,
  option_b: Schema.NonEmptyString,
  option_c: Schema.NonEmptyString,
  option_d: Schema.NonEmptyString
} as const

const GeneratedMcqSingleSchema = Schema.TaggedStruct("mcq_single", {
  ...GeneratedMcqCommonFields,
  correct_answer: AnswerLetterSchema
})

const GeneratedMcqMultiSchema = Schema.TaggedStruct("mcq_multi", {
  ...GeneratedMcqCommonFields,
  correct_answers: MultiAnswerSchema
})

const GeneratedTrueFalseSchema = Schema.TaggedStruct("true_false", {
  ...GeneratedBaseFields,
  statements: Schema.Array(
    Schema.Struct({ text: Schema.NonEmptyString, answer: Schema.Literal("B", "S") })
  ).pipe(Schema.minItems(3), Schema.maxItems(4))
})

export const GeneratedQuestionSchema = Schema.Union(
  GeneratedMcqSingleSchema,
  GeneratedMcqMultiSchema,
  GeneratedTrueFalseSchema
)
export type GeneratedQuestion = typeof GeneratedQuestionSchema.Type

/**
 * Normalize raw `exam_type` text from DB to a strict {@link ExamType}.
 * Handles legacy uppercase 'TKA' (default value before §8.6) and unknown
 * values (defaults to 'formatif' — current canonical default).
 */
export function normalizeExamType(raw: string | null | undefined): ExamType {
  if (!raw) return "formatif"
  const v = raw.trim().toLowerCase()
  switch (v) {
    case "latihan":
    case "formatif":
    case "sts":
    case "sas":
    case "tka":
      return v
    default:
      return "formatif"
  }
}
