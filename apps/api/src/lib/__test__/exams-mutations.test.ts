import type { UpdateExamInput } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { buildExamUpdateData } from "../exams-mutations"

describe("buildExamUpdateData", () => {
  it("includes only provided fields", () => {
    const input = { title: "Baru", durationMinutes: 90 } as UpdateExamInput
    expect(buildExamUpdateData(input)).toEqual({ title: "Baru", durationMinutes: 90 })
  })

  it("returns an empty map when nothing is provided", () => {
    expect(buildExamUpdateData({} as UpdateExamInput)).toEqual({})
  })

  it("includes semester when provided", () => {
    expect(buildExamUpdateData({ semester: "ganjil" } as UpdateExamInput)).toEqual({
      semester: "ganjil"
    })
  })
})
