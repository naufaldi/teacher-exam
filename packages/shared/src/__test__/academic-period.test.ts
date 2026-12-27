import { describe, expect, it } from "vitest"
import { academicYearFor, semesterFor, semesterStartFor } from "../academic-period.js"

describe("academic period", () => {
  it("puts December 2026 in semester ganjil of Tahun Pelajaran 2026/2027", () => {
    const today = new Date(2026, 11, 27)
    expect(academicYearFor(today)).toBe("2026/2027")
    expect(semesterFor(today)).toBe("ganjil")
    expect(semesterStartFor(today)).toEqual(new Date(2026, 6, 1))
  })

  it("puts April 2027 in semester genap of the same Tahun Pelajaran", () => {
    const today = new Date(2027, 3, 10)
    expect(academicYearFor(today)).toBe("2026/2027")
    expect(semesterFor(today)).toBe("genap")
    expect(semesterStartFor(today)).toEqual(new Date(2027, 0, 1))
  })

  it("starts a new Tahun Pelajaran on 1 July", () => {
    expect(academicYearFor(new Date(2027, 5, 30))).toBe("2026/2027")
    expect(academicYearFor(new Date(2027, 6, 1))).toBe("2027/2028")
  })
})
