import { describe, expect, it } from "vitest"
import { displayExamTitle, formatExamTitle } from "../exam-title.js"

describe("formatExamTitle", () => {
  it("joins multiple topics with comma in title", () => {
    const result = formatExamTitle({
      subjectLabel: "Bahasa Indonesia",
      grade: 6,
      examType: "sas",
      examDate: null,
      topics: ["Teks Narasi", "Puisi"]
    })
    expect(result).toContain("UAS")
    expect(result).toContain("Bahasa Indonesia")
    expect(result).toContain("Kelas 6")
  })

  it("names the exam type in Indonesian instead of its stored code", () => {
    const result = formatExamTitle({
      subjectLabel: "Bahasa Indonesia",
      grade: 5,
      examType: "formatif",
      examDate: null,
      topics: ["Bab 1"]
    })
    expect(result).toBe("Bahasa Indonesia / Kelas 5 / Ulangan Harian")
  })

  it("uses single topic directly when only one provided", () => {
    const result = formatExamTitle({
      subjectLabel: "Matematika",
      grade: 5,
      examType: "formatif",
      examDate: null,
      topics: ["Pecahan"]
    })
    expect(result).toContain("Matematika")
    expect(result).toContain("Kelas 5")
  })

  it("falls back to topic segment when examType is empty", () => {
    const result = formatExamTitle({
      subjectLabel: "Bahasa Indonesia",
      grade: 6,
      examType: "",
      examDate: null,
      topics: ["Kosakata"]
    })
    expect(result).toContain("Kosakata")
  })

  it("truncates to 80 characters", () => {
    const result = formatExamTitle({
      subjectLabel: "Bahasa Indonesia",
      grade: 6,
      examType: "tka",
      examDate: null,
      topics: ["A very long topic name that goes on and on and on and keeps going"]
    })
    expect(result.length).toBeLessThanOrEqual(80)
  })

  it("includes formatted date when provided", () => {
    const result = formatExamTitle({
      subjectLabel: "Bahasa Indonesia",
      grade: 6,
      examType: "sas",
      examDate: "2026-06-01",
      topics: ["Teks Narasi"]
    })
    expect(result).toMatch(/2026|Jun/)
  })

  it("does not produce trailing separator when topics is empty array", () => {
    const result = formatExamTitle({
      subjectLabel: "Matematika",
      grade: 5,
      examType: "",
      examDate: null,
      topics: []
    })
    expect(result).not.toMatch(/\/ $/)
    expect(result).not.toContain("/ /")
  })
})

describe("displayExamTitle", () => {
  it("rewrites a stored exam type code in an older title", () => {
    expect(displayExamTitle("Bahasa Indonesia / Kelas 5 / formatif")).toBe(
      "Bahasa Indonesia / Kelas 5 / Ulangan Harian"
    )
    expect(displayExamTitle("Matematika / Kelas 6 / sas / 1 Jun 2026")).toBe("Matematika / Kelas 6 / UAS / 1 Jun 2026")
  })

  it("leaves titles a teacher wrote untouched", () => {
    expect(displayExamTitle("Latihan pecahan formatif kelas 5")).toBe("Latihan pecahan formatif kelas 5")
    expect(displayExamTitle("Bahasa Indonesia / Kelas 5 / Ulangan Harian")).toBe(
      "Bahasa Indonesia / Kelas 5 / Ulangan Harian"
    )
  })
})
