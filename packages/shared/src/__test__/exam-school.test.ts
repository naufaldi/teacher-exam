import { describe, expect, it } from "vitest"
import { resolveExamSchoolName } from "../exam-school.js"

describe("resolveExamSchoolName", () => {
  it("uses the school typed for this exam over the profile school", () => {
    expect(resolveExamSchoolName("SD Negeri 3 Cempaka", "SD Negeri 1 Melati")).toBe("SD Negeri 3 Cempaka")
  })

  it("falls back to the profile school when the exam has none", () => {
    expect(resolveExamSchoolName(null, "SD Negeri 1 Melati")).toBe("SD Negeri 1 Melati")
    expect(resolveExamSchoolName("   ", " SD Negeri 1 Melati ")).toBe("SD Negeri 1 Melati")
  })

  it("is empty when neither the exam nor the profile names a school", () => {
    expect(resolveExamSchoolName(null, null)).toBe("")
    expect(resolveExamSchoolName("", undefined)).toBe("")
  })
})
