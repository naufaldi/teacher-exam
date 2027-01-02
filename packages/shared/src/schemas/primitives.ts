import { Schema } from "effect"
// ── Enums ──────────────────────────────────────────────────
export const ExamSubjectSchema = Schema.Literal(
  "bahasa_indonesia",
  "pendidikan_pancasila",
  "ipas",
  "bahasa_inggris",
  "matematika"
)
export type ExamSubject = typeof ExamSubjectSchema.Type

export const GradeSchema = Schema.Literal(1, 2, 3, 4, 5, 6)
export type Grade = typeof GradeSchema.Type

export const PhaseSchema = Schema.Literal("A", "B", "C")
export type Phase = typeof PhaseSchema.Type

export const CurriculumAvailabilitySchema = Schema.Literal(
  "ready",
  "stubbed",
  "missing",
  "disabled"
)
export type CurriculumAvailability = typeof CurriculumAvailabilitySchema.Type

export const SUBJECT_LABEL: Record<ExamSubject, string> = {
  bahasa_indonesia: "Bahasa Indonesia",
  pendidikan_pancasila: "Pendidikan Pancasila",
  ipas: "IPAS",
  bahasa_inggris: "Bahasa Inggris",
  matematika: "Matematika"
}

export const ExamDifficultySchema = Schema.Literal(
  "mudah",
  "sedang",
  "sulit",
  "campuran"
)
export type ExamDifficulty = typeof ExamDifficultySchema.Type

/**
 * Jenis lembar / asesmen. See PRD §8.6 and RFC §9 for steering profile.
 * Stored as text in `exams.exam_type`; legacy 'TKA' (uppercase) is normalized
 * to 'tka' at read-time.
 */
export const ExamTypeSchema = Schema.Literal(
  "latihan",
  "formatif",
  "sts",
  "sas",
  "tka"
)
export type ExamType = typeof ExamTypeSchema.Type

export const SemesterSchema = Schema.Literal("ganjil", "genap")
export type Semester = typeof SemesterSchema.Type

/**
 * Tahun pelajaran Indonesia: `YYYY/YYYY` where the second year is first + 1.
 */
export const AcademicYearSchema = Schema.String.pipe(
  Schema.transform(Schema.String, {
    decode: (value) => value.trim(),
    encode: (value) => value,
    strict: true
  }),
  Schema.nonEmptyString({ message: () => "Wajib diisi" }),
  Schema.pattern(/^\d{4}\/\d{4}$/, {
    message: () => "Tahun pelajaran harus berformat YYYY/YYYY"
  }),
  Schema.filter(
    (value) => {
      const [startRaw, endRaw] = value.split("/")
      const start = Number(startRaw)
      const end = Number(endRaw)
      return Number.isInteger(start) && Number.isInteger(end) && end === start + 1
    },
    {
      message: () => "Tahun pelajaran harus berurutan, mis. 2025/2026"
    }
  )
)
export type AcademicYear = typeof AcademicYearSchema.Type

/**
 * Cognitive level (Bloom). Optional on AI response in MVP — fully validated
 * post-generation in polish phase.
 */
export const CognitiveLevelSchema = Schema.Literal("C1", "C2", "C3", "C4")
export type CognitiveLevel = typeof CognitiveLevelSchema.Type

export const ReviewModeSchema = Schema.Literal("fast", "slow")
export type ReviewMode = typeof ReviewModeSchema.Type

export const ExamStatusSchema = Schema.Literal("draft", "final")
export type ExamStatus = typeof ExamStatusSchema.Type

export const AnswerSchema = Schema.Literal("a", "b", "c", "d")
export type Answer = typeof AnswerSchema.Type

export const AnswerLetterSchema = Schema.Literal("a", "b", "c", "d")
export type AnswerLetter = typeof AnswerLetterSchema.Type

export const MultiAnswerSchema = Schema.Array(AnswerLetterSchema).pipe(
  Schema.minItems(2),
  Schema.maxItems(3),
  Schema.filter((xs) => new Set(xs).size === xs.length, {
    message: () => "MultiAnswer must contain unique letters (no duplicates allowed)"
  })
)
export type MultiAnswer = typeof MultiAnswerSchema.Type

export const QuestionTypeSchema = Schema.Literal("mcq_single", "mcq_multi", "true_false")
export type QuestionType = typeof QuestionTypeSchema.Type

export const QuestionStatusSchema = Schema.Literal("pending", "accepted", "rejected")
export type QuestionStatus = typeof QuestionStatusSchema.Type

export const ValidationStatusSchema = Schema.Literal("valid", "needs_review", "invalid")
export type ValidationStatus = typeof ValidationStatusSchema.Type

export const QuestionDifficultySchema = Schema.Literal("mudah", "sedang", "sulit")
export type QuestionDifficulty = typeof QuestionDifficultySchema.Type

export const RegenerateDirectionSchema = Schema.Literal("easier", "harder", "simpler", "new_context", "wrong_key")
export type RegenerateDirection = typeof RegenerateDirectionSchema.Type

export const AnswerKeyCheckModeSchema = Schema.Literal("off", "sampled", "always")
export type AnswerKeyCheckMode = typeof AnswerKeyCheckModeSchema.Type

export const QualityFindingCodeSchema = Schema.Literal(
  "type_mix",
  "difficulty_mix",
  "topic_coverage",
  "duplicate_options",
  "near_duplicate",
  "answer_balance",
  "answer_key_mismatch",
  "invalid_latex",
  "figure_mismatch"
)
export type QualityFindingCode = typeof QualityFindingCodeSchema.Type
