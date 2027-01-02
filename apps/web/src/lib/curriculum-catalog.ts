import type {
  CurriculumAvailability,
  CurriculumBabTopicsResponse,
  CurriculumCatalogResponse,
  Grade
} from "@teacher-exam/shared"
import { FALLBACK_GENERATE_GRADES } from "./generate-exam-config.js"
import { SUBJECT_OPTIONS, type SubjectMeta } from "./subjects.js"

export type SubjectGradeOption = SubjectMeta & {
  availability: CurriculumAvailability
  optional: boolean
}

const AVAILABILITY_SUFFIX: Record<Exclude<CurriculumAvailability, "ready">, string> = {
  stubbed: "Sedang dipersiapkan",
  missing: "Belum tersedia",
  disabled: "Tidak tersedia"
}

export function formatSubjectGradeOptionLabel(option: SubjectGradeOption): string {
  const status = option.availability === "ready" ? "" : ` — ${AVAILABILITY_SUFFIX[option.availability]}`
  return `${option.label}${status}${option.optional ? " (Opsional)" : ""}`
}

/** Grades offered by the catalog, or every grade while it is unavailable or empty. */
export function catalogGrades(catalog: CurriculumCatalogResponse): ReadonlyArray<Grade> {
  const grades = Array.from(new Set(catalog.flatMap((item) => item.grades.map((entry) => entry.grade))))
  return grades.length > 0 ? grades.sort((a, b) => a - b) : FALLBACK_GENERATE_GRADES
}

export function subjectOptionsForGrade(
  catalog: CurriculumCatalogResponse,
  grade: Grade | undefined
): ReadonlyArray<SubjectGradeOption> {
  if (grade === undefined) return []
  return SUBJECT_OPTIONS.flatMap((meta) =>
    catalog.flatMap((item) => {
      const entry = item.key === meta.value ? item.grades.find((g) => g.grade === grade) : undefined
      return entry === undefined ? [] : [{ ...meta, availability: entry.availability, optional: item.optional }]
    })
  )
}

export function readySubjectsForGrade(
  catalog: CurriculumCatalogResponse,
  grade: Grade | undefined
): ReadonlyArray<SubjectMeta> {
  return subjectOptionsForGrade(catalog, grade).filter((subject) => subject.availability === "ready")
}

export function babTopicLabelsFromResponse(topics: CurriculumBabTopicsResponse): Array<string> {
  return topics.map((topic) => topic.label)
}
