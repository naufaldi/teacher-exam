import { expect, it } from "vitest"
import {
  displayExamTitle,
  duplicateExamTitle,
  EXAM_TITLE_MAX_LENGTH,
  formatExamTitle,
  isAutoExamTitle,
  refreshedExamTitle
} from "../exam-title.js"

const input = {
  subjectLabel: "Matematika",
  grade: 5,
  examType: "sas",
  examDate: "2026-08-24",
  topics: ["Pecahan", "Desimal"]
}
const exam = {
  title: "Matematika / Kelas 5 / UAS / Pecahan / 24 Agu 2026",
  subject: "matematika" as const,
  subjectLabel: null,
  grade: 5,
  examType: "sas",
  examDate: "2026-08-24",
  topics: ["Pecahan", "Desimal"]
}
const titled = (title: string) => ({ ...exam, title })

it.each([
  [{}, exam.title],
  [{ examType: "formatif", examDate: "2026-01-05" }, "Matematika / Kelas 5 / Ulangan Harian / Pecahan / 5 Jan 2026"],
  [{ examType: "" }, "Matematika / Kelas 5 / Pecahan / 24 Agu 2026"],
  [{ examDate: null }, "Matematika / Kelas 5 / UAS / Pecahan"],
  [{ examDate: "besok" }, "Matematika / Kelas 5 / UAS / Pecahan"],
  [{ examType: "", examDate: null }, "Matematika / Kelas 5 / Pecahan"],
  [{ examType: "", examDate: null, topics: [] }, "Matematika / Kelas 5"]
])("formats a title with %j", (patch, expected) => {
  expect(formatExamTitle({ ...input, ...patch })).toBe(expected)
})

it("keeps titles within 120 characters", () => {
  expect(EXAM_TITLE_MAX_LENGTH).toBe(120)
  const title = formatExamTitle({ ...input, topics: ["Topik ".repeat(60)] })
  expect(title.length).toBeLessThanOrEqual(120)
  expect(title).toMatch(/… \/ 24 Agu 2026$/)
  const copy = duplicateExamTitle(titled("x".repeat(120)))
  expect(copy).toHaveLength(120)
  expect(copy.endsWith(" (salinan)")).toBe(true)
})

it.each([
  ["Bahasa Indonesia / Kelas 5 / formatif", "Bahasa Indonesia / Kelas 5 / Ulangan Harian"],
  ["Matematika / Kelas 6 / sas / 1 Jun 2026", "Matematika / Kelas 6 / UAS / 1 Jun 2026"],
  ["Latihan pecahan formatif kelas 5", "Latihan pecahan formatif kelas 5"],
  ["Bahasa Indonesia / Kelas 5 / Ulangan Harian", "Bahasa Indonesia / Kelas 5 / Ulangan Harian"]
])("displays %s", (stored, shown) => expect(displayExamTitle(stored)).toBe(shown))

it.each([
  [exam.title, true],
  ["Matematika / Kelas 5 / UAS / 24 Agu 2026", true],
  ["Matematika / Kelas 5 / sas / 24 Agu 2026", true],
  ["Matematika / Kelas 5 / formatif", true],
  ["Matematika / Kelas 5 / Ulangan Harian", true],
  ["Remedial 5A", false],
  ["Matematika / Kelas 5 / Remedial", false],
  ["Matematika / Kelas 5 / UAS / Remedial", false]
])("treats %s as automatic: %s", (title, auto) => expect(isAutoExamTitle(titled(title))).toBe(auto))

it("refreshes only automatic titles when the date or type changes", () => {
  expect(isAutoExamTitle({ ...exam, examType: "SAS", examDate: "24 Agustus 2026" })).toBe(true)
  expect(refreshedExamTitle(exam, { examType: "sts", examDate: "2026-09-01" })).toBe(
    "Matematika / Kelas 5 / UTS / Pecahan / 1 Sep 2026"
  )
  expect(refreshedExamTitle(titled("Remedial"), { examType: "sts" })).toBeUndefined()
  expect(refreshedExamTitle(exam, { examType: "sas" })).toBeUndefined()
  expect(refreshedExamTitle(exam, {})).toBeUndefined()
})

it.each([
  ["Matematika / Kelas 5 / UAS", exam.title],
  ["Remedial", "Remedial (salinan)"],
  ["Remedial (salinan)", "Remedial (salinan)"]
])("duplicates %s", (title, copy) => expect(duplicateExamTitle(titled(title))).toBe(copy))
