import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { AdminCorrectGradeInputSchema, AdminListQuerySchema, AdminUpdateTeacherInputSchema } from "../admin.js"

const VERSION = "2026-12-01T00:00:00.000Z"

describe("admin management inputs", () => {
  it("accepts a profile edit limited to name, school and address", () => {
    const decoded = Schema.decodeUnknownEither(AdminUpdateTeacherInputSchema)({
      expectedUpdatedAt: VERSION,
      name: "  Rina Wulandari ",
      school: "SD Negeri 1",
      schoolAddress: null
    })
    expect(decoded).toEqual(
      Either.right({ expectedUpdatedAt: VERSION, name: "Rina Wulandari", school: "SD Negeri 1", schoolAddress: null })
    )
  })

  it.each(["email", "role", "password", "username"])("rejects a profile edit that carries %s", (field) => {
    const decoded = Schema.decodeUnknownEither(AdminUpdateTeacherInputSchema)({
      expectedUpdatedAt: VERSION,
      name: "Rina",
      school: null,
      schoolAddress: null,
      [field]: "x"
    })
    expect(Either.isLeft(decoded)).toBe(true)
  })

  it("requires a reason and a 0-100 score for a grade correction", () => {
    const decode = Schema.decodeUnknownEither(AdminCorrectGradeInputSchema)
    expect(Either.isLeft(decode({ expectedUpdatedAt: VERSION, score: 80, reason: "  " }))).toBe(true)
    expect(Either.isLeft(decode({ expectedUpdatedAt: VERSION, score: 101, reason: "Kunci jawaban salah" }))).toBe(true)
    expect(decode({ expectedUpdatedAt: VERSION, score: 67, reason: "Kunci jawaban nomor 2 salah" })).toEqual(
      Either.right({ expectedUpdatedAt: VERSION, score: 67, reason: "Kunci jawaban nomor 2 salah" })
    )
  })

  it("reads the page offset from the query string", () => {
    const decode = Schema.decodeUnknownEither(AdminListQuerySchema)
    expect(decode({ offset: "200" })).toEqual(Either.right({ offset: 200 }))
    expect(Either.isLeft(decode({ offset: "-1" }))).toBe(true)
  })
})
