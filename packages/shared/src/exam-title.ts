import { normalizeStoredExamDate } from "./exam-date.js"
import { normalizeExamType } from "./schemas/entities.js"
import type { ExamSubject } from "./schemas/primitives.js"
import { resolveExamSubjectLabel } from "./subject-label.js"

export const EXAM_TITLE_MAX_LENGTH = 120

export interface FormatExamTitleInput {
  subjectLabel: string
  grade: number
  examType: string
  examDate: string | null
  topics: ReadonlyArray<string>
}

const EXAM_TYPE_TITLE_LABELS: Readonly<Record<string, string>> = {
  latihan: "Latihan Soal",
  formatif: "Ulangan Harian",
  sts: "UTS",
  sas: "UAS",
  tka: "TKA"
}

export function examTypeLabel(examType: string): string {
  const trimmed = examType.trim()
  return EXAM_TYPE_TITLE_LABELS[trimmed.toLowerCase()] ?? trimmed
}

export function displayExamTitle(title: string): string {
  const segments = title.split(" / ")
  if (segments.length < 3 || !segments[1]?.startsWith("Kelas ")) return title
  return segments
    .map((segment, index) => (index === 2 ? examTypeLabel(segment) : segment))
    .join(" / ")
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]
const COPY_SUFFIX = " (salinan)"
const LEGACY_DATE = /^\d{1,2} \p{L}+\.? \d{4}$/u

/** The exam fields that decide its automatic title. */
export interface TitledExam {
  readonly title: string
  readonly subject: ExamSubject | null
  readonly subjectLabel?: string | null
  readonly grade: number
  readonly examType: string
  readonly examDate: string | null
  readonly topics: ReadonlyArray<string>
}

function shortDate(examDate: string | null): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalizeStoredExamDate(examDate) ?? "")
  return match ? `${Number(match[3])} ${SHORT_MONTHS[Number(match[2]) - 1]} ${match[1]}` : null
}

function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(max - 1, 0)).trimEnd()}…`
}

/** Builds the automatic title: subject, grade, exam type, main topic and date. */
export function formatExamTitle(input: FormatExamTitleInput): string {
  const { examDate, examType, grade, subjectLabel, topics } = input
  const head = [`${subjectLabel} / Kelas ${grade}`, examTypeLabel(examType)].filter(Boolean).join(" / ")
  const date = shortDate(examDate)
  const tail = date ? ` / ${date}` : ""
  const topic = topics.map((value) => value.replace(/\s+/g, " ").trim()).find(Boolean)
  const room = Math.max(EXAM_TITLE_MAX_LENGTH - head.length - tail.length - 3, 20)
  const middle = topic ? ` / ${shorten(topic, room)}` : ""
  return `${head}${middle}${tail}`.slice(0, EXAM_TITLE_MAX_LENGTH).trimEnd()
}

function titleInput(exam: TitledExam): FormatExamTitleInput {
  return {
    subjectLabel: resolveExamSubjectLabel({ subject: exam.subject, subjectLabel: exam.subjectLabel ?? null }),
    grade: exam.grade,
    examType: normalizeExamType(exam.examType),
    examDate: normalizeStoredExamDate(exam.examDate),
    topics: exam.topics
  }
}

function isLegacyAutoTitle(title: string, input: FormatExamTitleInput): boolean {
  const prefix = `${input.subjectLabel} / Kelas ${input.grade} / `
  if (!title.startsWith(prefix)) return false
  const [type = "", date, ...rest] = title.slice(prefix.length).split(" / ")
  const knownType = Object.hasOwn(EXAM_TYPE_TITLE_LABELS, type.toLowerCase()) ||
    Object.values(EXAM_TYPE_TITLE_LABELS).includes(type)
  return knownType && rest.length === 0 && (date === undefined || LEGACY_DATE.test(date))
}

/**
 * True when the title was generated. Older titles never followed later date or type edits,
 * so any exam type and date count for that format.
 */
export function isAutoExamTitle(exam: TitledExam): boolean {
  const input = titleInput(exam)
  return exam.title === formatExamTitle(input) || isLegacyAutoTitle(exam.title, input)
}

/** Returns the new automatic title when the date or type changes, or undefined to keep the current one. */
export function refreshedExamTitle(
  exam: TitledExam,
  changes: { readonly examType?: string | undefined; readonly examDate?: string | undefined }
): string | undefined {
  const before = titleInput(exam)
  const after = titleInput({
    ...exam,
    examType: changes.examType ?? exam.examType,
    examDate: changes.examDate ?? exam.examDate
  })
  if (before.examType === after.examType && before.examDate === after.examDate) return undefined
  return isAutoExamTitle(exam) ? formatExamTitle(after) : undefined
}

/** Title for a copy of the teacher's own sheet. */
export function duplicateExamTitle(exam: TitledExam): string {
  if (isAutoExamTitle(exam)) return formatExamTitle(titleInput(exam))
  const base = exam.title.trimEnd()
  const name = base.endsWith(COPY_SUFFIX) ? base.slice(0, -COPY_SUFFIX.length) : base
  return `${name.slice(0, EXAM_TITLE_MAX_LENGTH - COPY_SUFFIX.length).trimEnd()}${COPY_SUFFIX}`
}
