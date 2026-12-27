import { describe, expect, it } from "vitest"
import { resolveExamSchoolName } from "../exam-school.js"

describe("resolveExamSchoolName", () => {
  it("uses the school typed for this exam over the profile school", () => {
    expect(resolveExamSchoolName({ status: "draft", schoolName: "SD Negeri 3 Cempaka" }, "SD Negeri 1 Melati")).toBe(
      "SD Negeri 3 Cempaka"
    )
    expect(resolveExamSchoolName({ status: "final", schoolName: "SD Negeri 3 Cempaka" }, "SD Negeri 1 Melati")).toBe(
      "SD Negeri 3 Cempaka"
    )
  })

  it("suggests the profile school while the exam is still a draft", () => {
    expect(resolveExamSchoolName({ status: "draft", schoolName: null }, "SD Negeri 1 Melati")).toBe(
      "SD Negeri 1 Melati"
    )
    expect(resolveExamSchoolName({ status: "draft", schoolName: "   " }, " SD Negeri 1 Melati ")).toBe(
      "SD Negeri 1 Melati"
    )
  })

  it("keeps a finalized exam saved without a school blank, as the public share page shows it", () => {
    expect(resolveExamSchoolName({ status: "final", schoolName: null }, "SD Negeri 1 Melati")).toBe("")
    expect(resolveExamSchoolName({ status: "final", schoolName: "  " }, "SD Negeri 1 Melati")).toBe("")
  })

  it("is empty when neither the exam nor the profile names a school", () => {
    expect(resolveExamSchoolName({ status: "draft", schoolName: null }, null)).toBe("")
    expect(resolveExamSchoolName({ status: "draft", schoolName: "" }, undefined)).toBe("")
  })
})
