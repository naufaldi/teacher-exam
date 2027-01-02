import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { AdminCorrectGradeInputSchema, AdminListQuerySchema, AdminUpdateTeacherInputSchema } from "../admin.js"

const expectedUpdatedAt = "2026-12-01T00:00:00.000Z"
const profile = { expectedUpdatedAt, name: "Rina Wulandari", school: "SD Negeri 1", schoolAddress: null }
const correction = { expectedUpdatedAt, score: 67, reason: "Kunci jawaban nomor 2 salah" }

type Case = [string, Schema.Schema.AnyNoContext, unknown]

describe("admin management inputs", () => {
  it.each<[string, Schema.Schema.AnyNoContext, unknown, unknown]>([
    ["trims a profile edit", AdminUpdateTeacherInputSchema, { ...profile, name: "  Rina Wulandari " }, profile],
    ["accepts a reasoned grade correction", AdminCorrectGradeInputSchema, correction, correction],
    ["reads the page offset from the query", AdminListQuerySchema, { offset: "200" }, { offset: 200 }]
  ])("%s", (_label, schema, input, output) => {
    expect(Schema.decodeUnknownSync(schema)(input)).toEqual(output)
  })

  it.each<Case>([
    ...["email", "role", "password", "username"].map((
      field
    ): Case => [`a profile edit carrying ${field}`, AdminUpdateTeacherInputSchema, { ...profile, [field]: "x" }]),
    ["a correction without a reason", AdminCorrectGradeInputSchema, { ...correction, reason: "  " }],
    ["a correction above 100", AdminCorrectGradeInputSchema, { ...correction, score: 101 }],
    ["a negative offset", AdminListQuerySchema, { offset: "-1" }]
  ])("rejects %s", (_label, schema, input) => {
    expect(Either.isLeft(Schema.decodeUnknownEither(schema)(input))).toBe(true)
  })
})
