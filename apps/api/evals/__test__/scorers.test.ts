import { describe, expect, it } from "vitest"
import { resolveDifficultyDist } from "../../src/lib/exam-type-profile"
import { scoreCase } from "../scorers"
import { evalCase, mcq, multi, trueFalse } from "./helpers"

const balanced = [mcq(1, "a"), mcq(2, "b"), mcq(3, "c"), mcq(4, "d")]
const square = { type: "square", side: 5, measure: "area" }
const areaOptions = { a: "25", b: "20", c: "10", d: "5" }

describe("deterministic scorers", () => {
  it("scores the share of questions passing the production quality checks", () => {
    const c = evalCase({ composition: { mcqSingle: 4, mcqMulti: 0, trueFalse: 0 }, difficulty: "sedang" })
    expect(scoreCase(c, balanced).qualityChecks).toBe(1)
    expect(scoreCase(c, [mcq(1, "a"), mcq(2, "a", { text: mcq(1).text }), mcq(3, "c"), mcq(4, "d")]).qualityChecks)
      .toBe(0.75)
    const kept = balanced.map((q, i) => ({ ...q, findings: i < 2 ? ["answer_key_mismatch" as const] : [] }))
    expect(scoreCase(c, kept).qualityChecks).toBe(0.5)
    expect(scoreCase(c, []).qualityChecks).toBeNull()
  })

  it("does not read other findings as a stripped diagram", () => {
    const q = mcq(1, "a", {
      validationReason: "Topik \"Diagram batang\" belum terwakili",
      findings: ["topic_coverage"]
    })
    expect(scoreCase(evalCase(), [q]).diagramValidity).toBeNull()
    expect(scoreCase(evalCase(), [{ ...q, findings: ["figure_mismatch"] }]).diagramValidity).toBe(0)
  })

  it("scores valid output as the share of requested questions produced", () => {
    expect(scoreCase(evalCase(), balanced).validOutput).toBe(1)
    expect(scoreCase(evalCase(), balanced.slice(0, 3)).validOutput).toBe(0.75)
  })

  it("scores type mix by overlap with the requested composition", () => {
    const c = evalCase({ composition: { mcqSingle: 2, mcqMulti: 1, trueFalse: 1 } })
    expect(scoreCase(c, [mcq(1), mcq(2), multi(3), trueFalse(4)]).typeMix).toBe(1)
    expect(scoreCase(c, balanced).typeMix).toBe(0.5)
  })

  it("scores difficulty mix against the distribution the prompt requests", () => {
    const c = evalCase({ totalSoal: 10, examType: "tka" })
    const dist = resolveDifficultyDist("tka", "campuran", 10)
    const levels = Object.entries(dist).flatMap(([level, n]) => Array.from({ length: n }, () => level))
    const exact = levels.map((difficulty, i) => mcq(i + 1, "a", { difficulty }))
    expect(scoreCase(c, exact).difficultyMix).toBe(1)
    const allEasy = levels.map((_, i) => mcq(i + 1, "a", { difficulty: "Mudah" }))
    expect(scoreCase(c, allEasy).difficultyMix).toBeCloseTo(dist.mudah / 10)
  })

  it("scores topic coverage only when several topics are requested", () => {
    expect(scoreCase(evalCase(), balanced).topicCoverage).toBeNull()
    const c = evalCase({ topics: ["Bab 3: Harmoni dalam Ekosistem", "Bab 4: Air Sumber Kehidupan"] })
    expect(scoreCase(c, balanced).topicCoverage).toBe(0.5)
    const both = [mcq(1, "a", { topic: "harmoni dalam ekosistem" }), mcq(2, "b", { topic: "Bab 4" })]
    expect(scoreCase(c, both).topicCoverage).toBe(1)
    const wrongBab = [mcq(1, "a", { topic: "Bab 2: Majulah Daerahku!" })]
    expect(scoreCase(c, wrongBab).topicCoverage).toBe(0)
  })

  it("penalizes near-duplicate questions", () => {
    expect(scoreCase(evalCase(), balanced).uniqueness).toBe(1)
    const dup = [mcq(1), mcq(2, "a", { text: "Hewan apakah yang memakan tumbuhan saja ?" })]
    expect(scoreCase(evalCase(), dup).uniqueness).toBe(0.5)
  })

  it("does not treat shared generic stems with different content as duplicates", () => {
    const other = trueFalse(2, ["Matahari sumber cahaya", "Tanah komponen biotik", "Air dibutuhkan makhluk hidup"])
    expect(scoreCase(evalCase(), [trueFalse(1), other]).uniqueness).toBe(1)
  })

  it("scores answer-letter balance", () => {
    expect(scoreCase(evalCase(), balanced).answerBalance).toBe(1)
    expect(scoreCase(evalCase(), [mcq(1), mcq(2), mcq(3), mcq(4)]).answerBalance).toBe(0)
    const five = [...balanced, mcq(5, "a")]
    expect(scoreCase(evalCase({ totalSoal: 5 }), five).answerBalance).toBe(1)
    expect(scoreCase(evalCase(), balanced.slice(0, 3)).answerBalance).toBeNull()
  })

  it("scores LaTeX validity for matematika only", () => {
    expect(scoreCase(evalCase(), balanced).latexValidity).toBeNull()
    const c = evalCase({ subject: "matematika" })
    const qs = [mcq(1, "a", { text: "Hitung $\\frac{1}{2}$" }), mcq(2, "a", { text: "Hitung $\\frac{1}{2$" })]
    expect(scoreCase(c, qs).latexValidity).toBe(0.5)
  })

  it("scores diagram validity, including diagrams stripped during generation", () => {
    expect(scoreCase(evalCase(), balanced).diagramValidity).toBeNull()
    const qs = [
      mcq(1, "a", { options: areaOptions, figure: square }),
      mcq(2, "b", { options: areaOptions, figure: square }),
      mcq(3, "a", { figure: { type: "blob" } }),
      mcq(4, "a", { validationReason: "Kunci tidak sesuai diagram: diagram 25; teks kunci 20" })
    ]
    expect(scoreCase(evalCase(), qs).diagramValidity).toBe(0.25)
  })

  it("gives zero coverage scores and no other scores when nothing was generated", () => {
    const scores = scoreCase(evalCase(), [])
    expect(scores).toMatchObject({ validOutput: 0, typeMix: 0, difficultyMix: 0, uniqueness: null })
  })
})
