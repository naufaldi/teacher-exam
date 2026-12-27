export type AcademicSemester = "ganjil" | "genap"

const FIRST_SEMESTER_MONTH = 6

export function academicYearFor(date: Date): string {
  const year = date.getFullYear()
  const start = date.getMonth() >= FIRST_SEMESTER_MONTH ? year : year - 1
  return `${start}/${start + 1}`
}

export function semesterFor(date: Date): AcademicSemester {
  return date.getMonth() >= FIRST_SEMESTER_MONTH ? "ganjil" : "genap"
}

export function semesterStartFor(date: Date): Date {
  const month = date.getMonth() >= FIRST_SEMESTER_MONTH ? FIRST_SEMESTER_MONTH : 0
  return new Date(date.getFullYear(), month, 1)
}
