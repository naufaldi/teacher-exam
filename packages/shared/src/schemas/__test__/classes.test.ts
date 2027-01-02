import { Either, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  BulkCreateStudentsInputSchema,
  ClassSchema,
  CreateClassInputSchema,
  isCompleteClassTemplate,
  StudentSchema,
  UpdateClassInputSchema
} from "../classes.js"

const NOW = "2026-01-01T00:00:00.000Z"
const identity = { name: "Kelas 5A", schoolName: "SDN Jakarta", academicYear: "2025/2026", defaultExamType: "formatif" }
const defaults = { semester: "ganjil", defaultExamDate: "2026-05-14", defaultDurationMinutes: 60 }
const stored = {
  id: "cls-1",
  userId: "user-1",
  name: "Kelas 5A",
  schoolName: null,
  academicYear: null,
  semester: null,
  defaultExamType: null,
  defaultExamDate: null,
  defaultDurationMinutes: null,
  defaultInstructions: null,
  createdAt: NOW,
  updatedAt: NOW
}
const accepts = (schema: Schema.Schema.AnyNoContext, input: unknown) =>
  Either.isRight(Schema.decodeUnknownEither(schema)(input))

describe("classes schemas", () => {
  it.each<[string, Schema.Schema.AnyNoContext, unknown]>([
    ["a legacy class", ClassSchema, stored],
    ["a class with defaults", ClassSchema, { ...stored, ...identity, ...defaults, grade: 5, subject: "ipas" }],
    ["a student", StudentSchema, { id: "s-1", classId: "cls-1", name: "Budi", identifier: null, createdAt: NOW }],
    ["a student batch", BulkCreateStudentsInputSchema, {
      students: [{ name: "Budi", identifier: "001" }, { name: "Siti" }]
    }]
  ])("keeps every field of %s", (_label, schema, input) => {
    expect(Schema.decodeUnknownSync(schema)(input)).toEqual(input)
  })

  it.each([{ name: "" }, { subject: "fisika" }, { semester: "tengah" }])("rejects a stored class with %j", (patch) => {
    expect(accepts(ClassSchema, { ...stored, ...patch })).toBe(false)
  })

  it.each([[[]], [[{ name: "" }]]])("rejects the student batch %j", (students) => {
    expect(accepts(BulkCreateStudentsInputSchema, { students })).toBe(false)
  })

  describe.each([["create", CreateClassInputSchema], ["update", UpdateClassInputSchema]])("%s input", (_l, schema) => {
    it("trims the identity fields and keeps the defaults", () => {
      const padded = {
        ...identity,
        ...defaults,
        name: " Kelas 5A ",
        schoolName: " SDN Jakarta ",
        academicYear: " 2025/2026"
      }
      expect(Schema.decodeUnknownSync(schema)(padded)).toEqual({ ...identity, ...defaults })
    })

    it.each([
      { schoolName: undefined },
      { academicYear: undefined },
      { defaultExamType: undefined },
      { schoolName: "   " },
      { academicYear: "  " },
      { academicYear: "2025/2027" },
      { semester: "tengah" },
      { grade: 9 }
    ])("rejects %j", (patch) => {
      expect(accepts(schema, { ...identity, ...patch })).toBe(false)
    })
  })

  it.each([
    [{}, true],
    [{ schoolName: null, academicYear: null }, false],
    [{ defaultExamType: null }, false],
    [{ academicYear: "2025/2027" }, false]
  ])("isCompleteClassTemplate with %j is %s", (patch, complete) => {
    const cls = Schema.decodeUnknownSync(ClassSchema)({ ...stored, ...identity, ...patch })
    expect(isCompleteClassTemplate(cls)).toBe(complete)
  })
})
