import { ExamSubjectSchema, ExamTypeSchema, phaseForGrade, validateGenerateExamInput } from "@teacher-exam/shared"
import { Effect, Either } from "effect"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { isReadySibiPdfForGenerate } from "../../src/curriculum/catalog"
import { formatBabLabel } from "../../src/curriculum/parse-bab"
import { curriculumMdFilename } from "../../src/lib/curriculum"
import { resolveComposition } from "../../src/lib/exam-type-profile"
import { decodeDataset, loadDataset, toGenerateInput } from "../dataset"

const dataset = Effect.runSync(loadDataset())
const manifest = JSON.parse(readFileSync(new URL("../../src/curriculum/bab-manifest.json", import.meta.url), "utf8"))

describe("eval dataset", () => {
  it("is versioned with 20-24 uniquely named cases", () => {
    expect(dataset.version).toMatch(/^v\d+$/)
    expect(dataset.cases.length).toBeGreaterThanOrEqual(20)
    expect(dataset.cases.length).toBeLessThanOrEqual(24)
    expect(new Set(dataset.cases.map((c) => c.id)).size).toBe(dataset.cases.length)
  })

  it("covers every subject, phase, exam type and question type", () => {
    expect(new Set(dataset.cases.map((c) => c.subject))).toEqual(new Set(ExamSubjectSchema.literals))
    expect(new Set(dataset.cases.map((c) => phaseForGrade(c.grade)))).toEqual(new Set(["A", "B", "C"]))
    expect(new Set(dataset.cases.map((c) => c.examType))).toEqual(new Set(ExamTypeSchema.literals))
    const mixes = dataset.cases.map((c) => resolveComposition(c.examType, c.totalSoal, c.composition))
    for (const key of ["mcqSingle", "mcqMulti", "trueFalse"] as const) {
      expect(mixes.some((mix) => mix[key] > 0)).toBe(true)
    }
  })

  it("includes a synthetic PDF case", () => {
    expect(dataset.cases.some((c) => c.pdf !== undefined && c.pdf.pages.length > 0)).toBe(true)
  })

  it("uses only ready subject/grade pairs and real Bab topics", () => {
    for (const c of dataset.cases) {
      expect(isReadySibiPdfForGenerate(c.subject, c.grade), c.id).toBe(true)
      const book = manifest.books.find((b: { file: string }) => b.file === curriculumMdFilename(c.subject, c.grade))
      const labels = book.babs.filter((b: { bab: number }) => b.bab > 0)
        .map((b: { bab: number; title: string }) => formatBabLabel(b.bab, b.title))
      for (const topic of c.topics) expect(labels, c.id).toContain(topic)
    }
  })

  it("maps every case to a valid generation input", () => {
    for (const c of dataset.cases) {
      const input = toGenerateInput(c, c.pdf ? "pdf-1" : undefined)
      expect(validateGenerateExamInput(input), c.id).toBeNull()
      expect(input.totalSoal).toBe(c.totalSoal)
    }
  })

  it("rejects a dataset with duplicate case ids", () => {
    const first = dataset.cases[0]
    const result = Effect.runSync(Effect.either(decodeDataset({ version: "v1", cases: [first, first] })))
    expect(Either.isLeft(result)).toBe(true)
  })
})
