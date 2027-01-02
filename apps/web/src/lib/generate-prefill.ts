import type {
  AnswerKeyCheckMode,
  ExamSubject,
  GenerateExamInput,
  Grade,
  PdfUploadDetail,
  PdfUploadSummary,
  SourceMode,
  TemplateConfig
} from "@teacher-exam/shared"
import { SUBJECT_LABEL, TemplateConfigSchema } from "@teacher-exam/shared"
import { Either, Option, Schema } from "effect"
import { ApiClientError } from "./api-errors.js"
import { api } from "./api.js"
import { babTopicLabelsFromResponse, readySubjectsForGrade } from "./curriculum-catalog.js"
import type { GenerateDefaults } from "./generate-defaults.js"
import {
  type Composition,
  DEFAULT_COMPOSITION_BY_JENIS,
  DEFAULT_TOTAL_SOAL,
  rescaleComposition
} from "./generate-exam-config.js"

export interface GenerateReuseSearch {
  from?: string
  template?: string
}

/** Reads the search params that open Generate with saved settings. */
export function parseGenerateReuseSearch(search: Record<string, unknown>): GenerateReuseSearch {
  const result: GenerateReuseSearch = {}
  if (typeof search["from"] === "string" && search["from"] !== "") result.from = search["from"]
  if (typeof search["template"] === "string" && search["template"] !== "") result.template = search["template"]
  return result
}

export interface GeneratePrefill extends GenerateDefaults {
  readonly config?: TemplateConfig
  readonly pdf?: PdfUploadDetail
  readonly origin?: string
  readonly warnings: ReadonlyArray<string>
  readonly missingTopics: ReadonlyArray<string>
}

const NO_WARNINGS: GeneratePrefill = { warnings: [], missingTopics: [] }

export function defaultsPrefill(defaults: GenerateDefaults): GeneratePrefill {
  return { ...NO_WARNINGS, ...defaults }
}

/** Adapts a fetched PDF to the shape the library picker selects. */
export function pdfSummaryOf(pdf: PdfUploadDetail): PdfUploadSummary {
  return { id: pdf.id, status: pdf.status, filename: pdf.filename, fileSize: 0, createdAt: pdf.createdAt }
}

type Checked = { config: TemplateConfig; pdf?: PdfUploadDetail; warnings: Array<string>; missingTopics: Array<string> }

async function checkPdf(config: TemplateConfig): Promise<Checked> {
  const checked: Checked = { config, warnings: [], missingTopics: [] }
  if ((config.sourceMode ?? "default") === "default") return checked
  const { pdfUploadId, ...rest } = config
  const missing = {
    ...checked,
    config: rest,
    warnings: ["PDF yang tersimpan sudah tidak tersedia. Pilih atau upload PDF lain."]
  }
  if (pdfUploadId === undefined) return missing
  const result = await api.pdfUploads.get(pdfUploadId)
  if (Either.isLeft(result)) {
    if (result.left instanceof ApiClientError && result.left.status === 404) return missing
    return { ...missing, warnings: ["PDF yang tersimpan gagal dimuat. Pilih atau upload PDF lagi."] }
  }
  return result.right.status === "ready" ? { ...checked, pdf: result.right } : missing
}

async function checkTopics(checked: Checked): Promise<Checked> {
  const { config } = checked
  if (config.sourceMode === "pdf_guru") {
    return { ...checked, config: { ...config, topics: [], freeTopic: config.freeTopic ?? config.topics.join(", ") } }
  }
  const { grade, subject } = config
  if (subject === undefined) return checked
  const [catalog, babTopics] = await Promise.all([api.curriculum.catalog(), api.curriculum.babTopics(subject, grade)])
  if (Either.isRight(catalog)) {
    const ready = readySubjectsForGrade(catalog.right, grade)
    if (!ready.some((option) => option.value === subject)) {
      return {
        ...checked,
        config: { ...config, subject: ready[0]?.value ?? subject, topics: [] },
        warnings: [
          `${SUBJECT_LABEL[subject]} untuk Kelas ${grade} sedang tidak tersedia. Pilih mata pelajaran dan materi lain.`,
          ...checked.warnings
        ]
      }
    }
  }
  if (Either.isLeft(babTopics)) return checked
  const available = babTopicLabelsFromResponse(babTopics.right)
  return {
    ...checked,
    config: { ...config, topics: config.topics.filter((topic) => available.includes(topic)) },
    missingTopics: config.topics.filter((topic) => !available.includes(topic))
  }
}

async function fetchSaved(
  search: GenerateReuseSearch
): Promise<Option.Option<{ config: TemplateConfig; origin: string }>> {
  if (search.from !== undefined) {
    const result = await api.templates.fromExam(search.from)
    return Either.match(result, {
      onLeft: () => Option.none(),
      onRight: ({ title, ...config }) => Option.some({ config, origin: `Pengaturan diisi dari lembar “${title}”.` })
    })
  }
  const result = await api.templates.apply(search.template ?? "")
  return Either.match(result, {
    onLeft: () => Option.none(),
    onRight: ({ templateId: _templateId, ...config }) =>
      Option.some({ config, origin: "Pengaturan diisi dari template Anda." })
  })
}

/** Loads saved settings for Generate, dropping topics and PDFs that can no longer be used. */
export async function loadGeneratePrefill(
  search: GenerateReuseSearch,
  defaults: GenerateDefaults
): Promise<GeneratePrefill> {
  const saved = await fetchSaved(search)
  if (Option.isNone(saved)) {
    return { ...defaultsPrefill(defaults), warnings: ["Pengaturan tersimpan gagal dimuat. Silakan isi form di bawah."] }
  }
  const { config, missingTopics, pdf, warnings } = await checkTopics(await checkPdf(saved.value.config))
  const subject = config.subject ?? defaults.subject
  return {
    grade: config.grade,
    subject,
    config,
    ...(pdf !== undefined ? { pdf } : {}),
    origin: saved.value.origin,
    warnings,
    missingTopics
  }
}

export interface GenerateFormValues {
  readonly sourceMode: SourceMode
  readonly kelas: string
  readonly mapel: ExamSubject
  readonly customMapel: string
  readonly topics: ReadonlyArray<string>
  readonly freeTopic: string
  readonly pdfUploadId: string | null
  readonly kesulitan: TemplateConfig["difficulty"]
  readonly examType: NonNullable<TemplateConfig["examType"]>
  readonly totalSoal: number
  readonly composition: Composition
  readonly reviewMode: TemplateConfig["reviewMode"]
  readonly classContext: string
  readonly exampleQuestions: string
}

/** Builds a template config from the Generate form; none while the form is incomplete. */
export function templateConfigFromForm(form: GenerateFormValues): Option.Option<TemplateConfig> {
  const freeTopic = form.freeTopic.trim()
  const isPdfOnly = form.sourceMode === "pdf_guru"
  if (isPdfOnly && (freeTopic.length < 10 || form.customMapel.trim().length < 2)) return Option.none()
  const classContext = form.classContext.trim()
  const exampleQuestions = form.exampleQuestions.trim()
  return Schema.decodeUnknownOption(TemplateConfigSchema)({
    sourceMode: form.sourceMode,
    ...(isPdfOnly
      ? { subjectLabel: form.customMapel.trim(), freeTopic, topics: [freeTopic] }
      : { subject: form.mapel, topics: [...form.topics] }),
    ...(form.sourceMode !== "default" && form.pdfUploadId !== null
      ? { pdfUploadId: form.pdfUploadId }
      : {}),
    grade: Number(form.kelas),
    difficulty: form.kesulitan,
    reviewMode: form.reviewMode,
    examType: form.examType,
    totalSoal: form.totalSoal,
    composition: form.composition,
    ...(classContext !== "" ? { classContext } : {}),
    ...(exampleQuestions !== "" ? { exampleQuestions } : {})
  })
}

/** Editable state of the Generate form; `customTopic` is `null` while its input is hidden. */
export interface GenerateForm extends Omit<GenerateFormValues, "pdfUploadId" | "topics"> {
  readonly topics: Array<string>
  readonly customTopic: string | null
  readonly answerKeyCheck: AnswerKeyCheckMode
}

export const NO_TOPICS: Pick<GenerateForm, "topics" | "customTopic"> = { topics: [], customTopic: null }

/** Default question mix of `examType`, scaled to `total`. */
export function compositionFor(examType: GenerateForm["examType"], total: number): Composition {
  return rescaleComposition(DEFAULT_COMPOSITION_BY_JENIS[examType], DEFAULT_TOTAL_SOAL[examType], total)
}

export function totalSoalError(total: number): string | null {
  if (!Number.isInteger(total) || total < 5) return "Minimum 5 soal"
  return total > 50 ? "Maksimum 50 soal" : null
}

/** Starting form values from saved settings or the teacher's defaults. */
export function initialGenerateForm(prefill: GeneratePrefill, config = prefill.config): GenerateForm {
  const examType = config?.examType ?? "formatif"
  const totalSoal = config?.totalSoal ?? DEFAULT_TOTAL_SOAL[examType]
  return {
    sourceMode: config?.sourceMode ?? "default",
    kelas: String(config?.grade ?? prefill.grade ?? ""),
    mapel: config?.subject ?? prefill.subject ?? "bahasa_indonesia",
    customMapel: config?.subjectLabel ?? "",
    topics: [...(config?.topics ?? [])],
    customTopic: null,
    freeTopic: config?.freeTopic ?? "",
    kesulitan: config?.difficulty ?? "campuran",
    examType,
    totalSoal,
    composition: config?.composition ??
      (config?.totalSoal === undefined ? DEFAULT_COMPOSITION_BY_JENIS[examType] : compositionFor(examType, totalSoal)),
    reviewMode: config?.reviewMode ?? "fast",
    answerKeyCheck: "off",
    classContext: config?.classContext ?? "",
    exampleQuestions: config?.exampleQuestions ?? ""
  }
}

/** Builds the generate request from the form, without its PDF. */
export function generateInputFromForm(form: GenerateForm): GenerateExamInput {
  const freeTopic = form.freeTopic.trim()
  return {
    sourceMode: form.sourceMode,
    ...(form.sourceMode === "pdf_guru" ? { subjectLabel: form.customMapel.trim() } : { subject: form.mapel }),
    grade: Number(form.kelas) as Grade,
    difficulty: form.kesulitan,
    topics: form.sourceMode === "pdf_guru" && form.topics.length === 0 ? [freeTopic] : form.topics,
    reviewMode: form.reviewMode,
    ...(form.answerKeyCheck !== "off" ? { answerKeyCheck: form.answerKeyCheck } : {}),
    examType: form.examType,
    totalSoal: form.totalSoal,
    composition: form.composition,
    asyncJob: import.meta.env["VITE_ASYNC_GENERATE"] === "true",
    classContext: form.classContext.trim() || undefined,
    exampleQuestions: form.exampleQuestions.trim() || undefined,
    ...(form.sourceMode === "pdf_guru" && freeTopic !== "" ? { freeTopic } : {})
  }
}
