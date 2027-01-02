import { describe, expect, it } from "vitest"
import {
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

describe("formatExamTitle with topic", () => {
  it("includes the main topic", () => {
    expect(formatExamTitle(input)).toBe(exam.title)
  })

  it("shortens a long topic and keeps the date", () => {
    const title = formatExamTitle({ ...input, topics: ["Topik ".repeat(60)] })
    expect(title.length).toBeLessThanOrEqual(EXAM_TITLE_MAX_LENGTH)
    expect(title).toMatch(/… \/ 24 Agu 2026$/)
  })

  it("omits a date it cannot read", () => {
    expect(formatExamTitle({ ...input, examDate: "besok" })).toBe("Matematika / Kelas 5 / UAS / Pecahan")
  })
})

describe("isAutoExamTitle", () => {
  it.each([
    exam.title,
    "Matematika / Kelas 5 / UAS / 24 Agu 2026",
    "Matematika / Kelas 5 / sas / 24 Agu 2026",
    "Matematika / Kelas 5 / formatif",
    "Matematika / Kelas 5 / Ulangan Harian"
  ])("recognizes %s", (title) => {
    expect(isAutoExamTitle({ ...exam, title })).toBe(true)
  })

  it.each(["Remedial 5A", "Matematika / Kelas 5 / Remedial", "Matematika / Kelas 5 / UAS / Remedial"])(
    "treats %s as custom",
    (title) => {
      expect(isAutoExamTitle({ ...exam, title })).toBe(false)
    }
  )

  it("matches legacy stored values the same way the API returns them", () => {
    expect(isAutoExamTitle({ ...exam, examType: "SAS", examDate: "24 Agustus 2026" })).toBe(true)
  })
})

describe("refreshedExamTitle", () => {
  it("follows date and type changes", () => {
    expect(refreshedExamTitle(exam, { examType: "sts", examDate: "2026-09-01" })).toBe(
      "Matematika / Kelas 5 / UTS / Pecahan / 1 Sep 2026"
    )
  })

  it("leaves custom titles and unchanged values alone", () => {
    expect(refreshedExamTitle({ ...exam, title: "Remedial" }, { examType: "sts" })).toBeUndefined()
    expect(refreshedExamTitle(exam, { examType: "sas" })).toBeUndefined()
    expect(refreshedExamTitle(exam, {})).toBeUndefined()
  })
})

describe("duplicateExamTitle", () => {
  it("regenerates an automatic title", () => {
    expect(duplicateExamTitle({ ...exam, title: "Matematika / Kelas 5 / UAS" })).toBe(exam.title)
  })

  it("marks a custom title once", () => {
    expect(duplicateExamTitle({ ...exam, title: "Remedial" })).toBe("Remedial (salinan)")
    expect(duplicateExamTitle({ ...exam, title: "Remedial (salinan)" })).toBe("Remedial (salinan)")
  })

  it("stays within the maximum length", () => {
    const title = duplicateExamTitle({ ...exam, title: "x".repeat(EXAM_TITLE_MAX_LENGTH) })
    expect(title).toHaveLength(EXAM_TITLE_MAX_LENGTH)
    expect(title.endsWith(" (salinan)")).toBe(true)
  })
})
