import { ExamSubjectSchema, ExamTypeSchema, phaseForGrade, validateGenerateExamInput } from "@teacher-exam/shared"
import { Effect } from "effect"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { isReadySibiPdfForGenerate } from "../../src/curriculum/catalog"
import { formatBabLabel } from "../../src/curriculum/parse-bab"
import { curriculumMdFilename } from "../../src/lib/curriculum"
import { resolveComposition, resolveDifficultyDist } from "../../src/lib/exam-type-profile"
import { FIXTURE_BASELINE, FixturesSchema, runOffline } from "../cli"
import { DatasetSchema, type EvalCase, loadDataset, toGenerateInput } from "../dataset"
import { decode, readJson } from "../errors"
import { aggregate, ReportSchema } from "../report"
import { DETERMINISTIC_METRICS, type DeterministicMetric, type EvalQuestion, scoreCase } from "../scorers"
import { balanced, errorOf, evalCase, mcq, multi, trueFalse } from "./helpers"

const dataset = Effect.runSync(loadDataset())

describe("eval dataset and fixtures", () => {
  it("covers every subject, phase, exam type, question type and a PDF", async () => {
    const { cases } = dataset
    expect(cases.length).toBeGreaterThanOrEqual(20)
    expect(cases.length).toBeLessThanOrEqual(24)
    expect(new Set(cases.map((c) => c.subject))).toEqual(new Set(ExamSubjectSchema.literals))
    expect(new Set(cases.map((c) => phaseForGrade(c.grade)))).toEqual(new Set(["A", "B", "C"]))
    expect(new Set(cases.map((c) => c.examType))).toEqual(new Set(ExamTypeSchema.literals))
    const mixes = cases.map((c) => resolveComposition(c.examType, c.totalSoal, c.composition))
    for (const key of ["mcqSingle", "mcqMulti", "trueFalse"] as const) expect(mixes.some((m) => m[key] > 0)).toBe(true)
    expect(cases.some((c) => (c.pdf?.pages.length ?? 0) > 0)).toBe(true)
    const twice = { version: "v1", cases: [cases[0], cases[0]] }
    expect(await errorOf(decode(DatasetSchema, twice, "dataset"))).toContain("Duplicate case ids")
  })

  it("uses ready books, real Bab topics and valid generation input", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../../src/curriculum/bab-manifest.json", import.meta.url), "utf8")
    )
    for (const c of dataset.cases) {
      expect(isReadySibiPdfForGenerate(c.subject, c.grade), c.id).toBe(true)
      const book = manifest.books.find((b: any) => b.file === curriculumMdFilename(c.subject, c.grade))
      const labels = book.babs.filter((b: any) => b.bab > 0).map((b: any) => formatBabLabel(b.bab, b.title))
      expect(labels, c.id).toEqual(expect.arrayContaining([...c.topics]))
      const input = toGenerateInput(c, c.pdf ? "pdf-1" : undefined)
      expect(validateGenerateExamInput(input), c.id).toBeNull()
      expect(input.totalSoal).toBe(c.totalSoal)
    }
  })

  it("scores the planted fixture defects as recorded in the synthetic baseline", () => {
    const { cases } = Effect.runSync(runOffline)
    const fixtures = Effect.runSync(readJson(new URL("../fixtures/outputs.json", import.meta.url), FixturesSchema))
    expect(Object.keys(fixtures.outputs).sort()).toEqual(dataset.cases.map((c) => c.id).sort())
    expect(cases.filter((c) => c.error !== undefined)).toEqual([])

    const metrics = aggregate(cases)
    for (const m of DETERMINISTIC_METRICS) {
      expect(metrics[m], m).toBeGreaterThan(0)
      expect(metrics[m], m).toBeLessThan(1)
    }
    const planted: Array<[string, string, number]> = [
      ["ipas-5-sts", "validOutput", 0.9],
      ["bindo-5-tka", "typeMix", 0.9],
      ["bindo-2-latihan", "difficultyMix", 0],
      ["pancasila-5-sts", "topicCoverage", 0.5],
      ["ipas-4-sas", "uniqueness", 0.9],
      ["bing-3-formatif", "answerBalance", 0],
      ["mtk-6-sas", "latexValidity", 0.9],
      ["mtk-4-formatif", "diagramValidity", 0.5]
    ]
    for (const [id, metric, score] of planted) {
      expect(cases.find((c) => c.id === id)?.scores[metric], `${id} ${metric}`).toBe(score)
    }

    const baseline = Effect.runSync(readJson(FIXTURE_BASELINE, ReportSchema))
    expect(baseline).toMatchObject({ source: "offline-fixture", usage: { calls: 0 } })
    expect(baseline.note).toContain("OFFLINE FIXTURE BASELINE")
    expect(baseline.note).toContain("--record-baseline")
    expect(metrics).toEqual(baseline.metrics)
  })
})

describe("deterministic scorers", () => {
  const onlyMcq = { composition: { mcqSingle: 4, mcqMulti: 0, trueFalse: 0 }, difficulty: "sedang" as const }
  const mixed = { composition: { mcqSingle: 2, mcqMulti: 1, trueFalse: 1 } }
  const twoTopics = { topics: ["Bab 3: Harmoni dalam Ekosistem", "Bab 4: Air Sumber Kehidupan"] }
  const topic = (n: number, t: string) => mcq(n, "a", { topic: t })
  const text = (n: number, t: string) => mcq(n, "a", { text: t })
  const area = { options: { a: "25", b: "20", c: "10", d: "5" }, figure: { type: "square", side: 5, measure: "area" } }
  const note = { validationReason: "Topik \"Diagram batang\" belum terwakili" }

  it("gives a clean sheet full marks and an empty sheet none", () => {
    expect(scoreCase(evalCase(onlyMcq), balanced)).toMatchObject({
      validOutput: 1,
      typeMix: 1,
      uniqueness: 1,
      answerBalance: 1,
      qualityChecks: 1,
      topicCoverage: null,
      latexValidity: null,
      diagramValidity: null
    })
    expect(scoreCase(evalCase(), [])).toMatchObject({
      validOutput: 0,
      typeMix: 0,
      difficultyMix: 0,
      uniqueness: null,
      qualityChecks: null
    })
  })

  it.each<[DeterministicMetric, number | null, Partial<EvalCase>, Array<EvalQuestion>]>([
    ["validOutput", 0.75, {}, balanced.slice(0, 3)],
    ["qualityChecks", 0.75, onlyMcq, [mcq(1, "a"), mcq(2, "a", { text: mcq(1).text }), mcq(3, "c"), mcq(4, "d")]],
    ["qualityChecks", 0.5, onlyMcq, balanced.map((q, i) => ({ ...q, findings: i < 2 ? ["answer_key_mismatch"] : [] }))],
    ["typeMix", 1, mixed, [mcq(1), mcq(2), multi(3), trueFalse(4)]],
    ["typeMix", 0.5, mixed, balanced],
    ["topicCoverage", 0.5, twoTopics, balanced],
    ["topicCoverage", 1, twoTopics, [topic(1, "harmoni dalam ekosistem"), topic(2, "Bab 4")]],
    ["topicCoverage", 0, twoTopics, [topic(1, "Bab 2: Majulah Daerahku!")]],
    ["uniqueness", 0.5, {}, [mcq(1), text(2, "Hewan apakah yang memakan tumbuhan saja ?")]],
    ["uniqueness", 1, {}, [
      trueFalse(1),
      trueFalse(2, ["Matahari sumber cahaya", "Tanah komponen biotik", "Air dibutuhkan makhluk hidup"])
    ]],
    ["answerBalance", 0, {}, [mcq(1), mcq(2), mcq(3), mcq(4)]],
    ["answerBalance", 1, { totalSoal: 5 }, [...balanced, mcq(5, "a")]],
    ["answerBalance", null, {}, balanced.slice(0, 3)],
    ["latexValidity", 0.5, { subject: "matematika" }, [
      text(1, "Hitung $\\frac{1}{2}$"),
      text(2, "Hitung $\\frac{1}{2$")
    ]],
    ["diagramValidity", 0.25, {}, [
      mcq(1, "a", area),
      mcq(2, "b", area),
      mcq(3, "a", { figure: { type: "blob" } }),
      mcq(4, "a", { validationReason: "Kunci tidak sesuai diagram: diagram 25; teks kunci 20" })
    ]],
    ["diagramValidity", null, {}, [mcq(1, "a", { ...note, findings: ["topic_coverage"] })]],
    ["diagramValidity", 0, {}, [mcq(1, "a", { ...note, findings: ["figure_mismatch"] })]]
  ])("scores %s as %s", (metric, score, overrides, questions) => {
    expect(scoreCase(evalCase(overrides), questions)[metric]).toBe(score)
  })

  it("scores difficulty mix against the distribution the prompt requests", () => {
    const c = evalCase({ totalSoal: 10, examType: "tka" })
    const dist = resolveDifficultyDist("tka", "campuran", 10)
    const levels = Object.entries(dist).flatMap(([level, n]) => Array.from({ length: n }, () => level))
    const score = (pick: (level: string) => string) =>
      scoreCase(c, levels.map((level, i) => mcq(i + 1, "a", { difficulty: pick(level) }))).difficultyMix
    expect(score((level) => level)).toBe(1)
    expect(score(() => "Mudah")).toBeCloseTo(dist.mudah / 10)
  })
})
