import type { CurriculumCatalogResponse, ExamSubject, Grade } from "@teacher-exam/shared"
import { SUBJECT_OPTIONS, type SubjectMeta } from "./subjects.js"

type TipsContext = { subject: ExamSubject; grade: Grade }

export function formatAcademicPeriod(date: Date): string {
  const semester = date.getMonth() >= 6 ? 1 : 2
  const startYear = date.getFullYear() - (semester === 1 ? 0 : 1)
  return `Tahun Pelajaran ${startYear}/${startYear + 1} · Semester ${semester}`
}

const readyCombos = (catalog: CurriculumCatalogResponse): Array<TipsContext> =>
  catalog.flatMap((item) =>
    item.grades
      .filter((entry) => entry.availability === "ready")
      .map((entry) => ({ subject: item.key as ExamSubject, grade: entry.grade as Grade }))
  )

export function readySubjectMetas(catalog: CurriculumCatalogResponse): ReadonlyArray<SubjectMeta> {
  const ready = new Set(readyCombos(catalog).map((combo) => combo.subject))
  return SUBJECT_OPTIONS.filter((subject) => ready.has(subject.value))
}

export function readyGradeLabel(catalog: CurriculumCatalogResponse): string {
  const grades = readyCombos(catalog).map((combo) => combo.grade)
  if (grades.length === 0) return "Kelas 1–6"
  const [min, max] = [Math.min(...grades), Math.max(...grades)]
  return min === max ? `Kelas ${min}` : `Kelas ${min}–${max}`
}

export function heroCurriculumParagraph(catalog: CurriculumCatalogResponse): string {
  const labels = readySubjectMetas(catalog).map((s) => s.label)
  const gradeText = readyGradeLabel(catalog)
  if (labels.length === 0) {
    return `Siap menyiapkan lembar ujian hari ini? Kurikulum Merdeka terpasang otomatis untuk ${gradeText}.`
  }
  const mapelList = labels.length <= 2 ?
    labels.join(" dan ") :
    `${labels.slice(0, -1).join(", ")}, dan ${labels[labels.length - 1]}`
  return `Siap menyiapkan lembar ujian hari ini? Kurikulum Merdeka sudah terpasang otomatis untuk ${mapelList} (${gradeText}).`
}

export function generateCardDescription(catalog: CurriculumCatalogResponse): string {
  const count = readySubjectMetas(catalog).length
  return `Satu paket soal pilihan ganda selaras Capaian Pembelajaran Kurikulum Merdeka — ${count} mapel siap generate untuk ${
    readyGradeLabel(catalog)
  }.`
}

export function resolveTipsContext(catalog: CurriculumCatalogResponse, lastExam: TipsContext | null): TipsContext {
  if (lastExam) return { subject: lastExam.subject, grade: lastExam.grade }
  return readyCombos(catalog)[0] ?? { subject: "bahasa_indonesia", grade: 5 }
}
