import {
  brandPdfUploadId,
  ExamDifficultySchema,
  ExamSubjectSchema,
  ExamTypeSchema,
  type GenerateExamInput,
  GradeSchema,
  SUBJECT_LABEL
} from "@teacher-exam/shared"
import { type Effect, Schema } from "effect"
import { selectChosenBabText } from "../src/curriculum/bab-index"
import { CURRICULUM_CORPUS } from "../src/curriculum/corpus"
import { curriculumMdFilename } from "../src/lib/curriculum"
import { decode, type EvalError, readJson } from "./errors"

const Count = Schema.Int.pipe(Schema.greaterThanOrEqualTo(0))

const SyntheticPdfSchema = Schema.Struct({
  mode: Schema.Literal("pdf_guru", "combine"),
  freeTopic: Schema.optional(Schema.String.pipe(Schema.minLength(10))),
  attachPdf: Schema.Boolean,
  pages: Schema.NonEmptyArray(Schema.NonEmptyString)
})

export const EvalCaseSchema = Schema.Struct({
  id: Schema.NonEmptyString.pipe(Schema.brand("EvalCaseId")),
  subject: ExamSubjectSchema,
  grade: GradeSchema,
  examType: ExamTypeSchema,
  difficulty: ExamDifficultySchema,
  topics: Schema.NonEmptyArray(Schema.NonEmptyString).pipe(Schema.maxItems(8)),
  totalSoal: Schema.Int.pipe(Schema.between(5, 50)),
  composition: Schema.optional(Schema.Struct({ mcqSingle: Count, mcqMulti: Count, trueFalse: Count })),
  pdf: Schema.optional(SyntheticPdfSchema)
})
export type EvalCase = typeof EvalCaseSchema.Type

export const DatasetSchema = Schema.Struct({
  version: Schema.String.pipe(Schema.pattern(/^v\d+$/)),
  cases: Schema.NonEmptyArray(EvalCaseSchema)
}).pipe(
  Schema.filter((d) => new Set(d.cases.map((c) => c.id)).size === d.cases.length || "Duplicate case ids")
)
export type Dataset = typeof DatasetSchema.Type

export const decodeDataset = (raw: unknown): Effect.Effect<Dataset, EvalError> => decode(DatasetSchema, raw, "dataset")

/** Loads the current versioned dataset. */
export const loadDataset = (): Effect.Effect<Dataset, EvalError> =>
  readJson(new URL("./dataset/v1.json", import.meta.url), DatasetSchema)

/** Builds the request a teacher would send for this case. */
export function toGenerateInput(c: EvalCase, pdfUploadId?: string): GenerateExamInput {
  const shared = {
    grade: c.grade,
    difficulty: c.difficulty,
    topics: c.topics,
    reviewMode: "fast" as const,
    examType: c.examType,
    totalSoal: c.totalSoal,
    ...(c.composition !== undefined ? { composition: c.composition } : {})
  }
  if (c.pdf === undefined || pdfUploadId === undefined) return { ...shared, sourceMode: "default", subject: c.subject }
  const pdf = { ...shared, pdfUploadId: brandPdfUploadId(pdfUploadId), includePdfImages: c.pdf.attachPdf }
  return c.pdf.mode === "pdf_guru"
    ? {
      ...pdf,
      sourceMode: "pdf_guru",
      subjectLabel: SUBJECT_LABEL[c.subject],
      freeTopic: c.pdf.freeTopic ?? c.topics.join(", ")
    }
    : { ...pdf, sourceMode: "combine", subject: c.subject }
}

const MATERIAL_CHARS = 24_000

/** Source text shown to the judges, with an equal share for each topic and the synthetic PDF. */
export function sourceMaterial(c: Pick<EvalCase, "subject" | "grade" | "topics" | "pdf">): string {
  const corpus = CURRICULUM_CORPUS[curriculumMdFilename(c.subject, c.grade)] ?? ""
  const sections = [
    ...(c.pdf !== undefined ? [c.pdf.pages.join("\n\n")] : []),
    ...(c.pdf?.mode === "pdf_guru" ? [] : c.topics.map((topic) => selectChosenBabText(corpus, [topic])))
  ]
  const budget = Math.floor(MATERIAL_CHARS / sections.length)
  return sections.map((section) => section.slice(0, budget)).join("\n\n")
}
