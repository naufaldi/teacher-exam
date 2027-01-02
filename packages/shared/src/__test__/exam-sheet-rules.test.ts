import { expect, it } from "vitest"
import { academicYearFor, semesterFor, semesterStartFor } from "../academic-period.js"
import { formatExamDateLabel } from "../exam-date.js"
import { resolveExamSchoolName } from "../exam-school.js"
import {
  DEFAULT_COMPOSITION,
  DEFAULT_TOTAL_SOAL,
  kopLabelFor,
  pointsPerQuestion,
  questionCorrectLabel,
  rescaleComposition,
  totalPoints
} from "../exam-sheet-rules.js"
import { formatMcqOption, type McqOptionLetter } from "../format-mcq-option.js"
import { type FunnelStage, recordFunnelStage } from "../funnel.js"
import type { Question } from "../schemas/entities.js"
import type { ExamType } from "../schemas/primitives.js"
import { resolveExamSubjectLabel } from "../subject-label.js"

it.each([[20, "5"], [25, "4"], [50, "2"], [30, "100/30"], [40, "100/40"], [0, "0"]])(
  "splits 100 points over %i questions as %s",
  (total, expected) => expect(pointsPerQuestion(total)).toBe(expected)
)

it.each([
  [{ _tag: "mcq_single", correct: "b" }, "B"],
  [{ _tag: "mcq_multi", correct: ["a", "c"] }, "A, C"],
  [{ _tag: "true_false", statements: [{ answer: true }, { answer: false }, { answer: true }] }, "B, S, B"]
])("prints the answer key %#", (question, expected) => {
  expect(questionCorrectLabel(question as unknown as Question)).toBe(expected)
})

it("totals points, labels exam types and fills the default mix", () => {
  expect([totalPoints(0), totalPoints(3)]).toEqual([0, 100])
  expect([kopLabelFor("sts"), kopLabelFor("lain")]).toEqual(["PENILAIAN TENGAH SEMESTER", "LAIN"])
  for (const type of Object.keys(DEFAULT_TOTAL_SOAL) as Array<ExamType>) {
    const { mcqMulti, mcqSingle, trueFalse } = DEFAULT_COMPOSITION[type]
    expect(mcqSingle + mcqMulti + trueFalse).toBe(DEFAULT_TOTAL_SOAL[type])
  }
  expect(rescaleComposition(DEFAULT_COMPOSITION.sas, 25, 50)).toEqual({ mcqSingle: 30, mcqMulti: 10, trueFalse: 10 })
})

it.each<[McqOptionLetter, string, string]>([
  ["a", "a. kalimat penjelas", "a. kalimat penjelas"],
  ["a", "a. a. kalimat penjelas", "a. kalimat penjelas"],
  ["b", "gagasan utama", "b. gagasan utama"],
  ["a", "b. gagasan utama", "a. b. gagasan utama"],
  ["a", "apel merah", "a. apel merah"]
])("writes option %s for %j once", (letter, body, line) => expect(formatMcqOption(letter, body).line).toBe(line))

it.each([
  ["draft", "SD 3", "SD 1", "SD 3"],
  ["final", "SD 3", "SD 1", "SD 3"],
  ["draft", null, "SD 1", "SD 1"],
  ["draft", "   ", " SD 1 ", "SD 1"],
  ["final", null, "SD 1", ""],
  ["final", "  ", "SD 1", ""],
  ["draft", null, null, ""],
  ["draft", "", undefined, ""]
])("resolves the school of a %s exam named %j", (status, schoolName, profile, expected) => {
  expect(resolveExamSchoolName({ status, schoolName }, profile)).toBe(expected)
})

it("prefers a custom subject label", () => {
  expect(resolveExamSubjectLabel({ subject: "ipas", subjectLabel: "Seni Budaya" })).toBe("Seni Budaya")
  expect(resolveExamSubjectLabel({ subject: "ipas", subjectLabel: null })).toBe("IPAS")
  expect(resolveExamSubjectLabel({ subject: null, subjectLabel: "PJOK" })).toBe("PJOK")
  expect(resolveExamSubjectLabel({ subject: null })).toBe("Mata Pelajaran")
})

it.each([
  [new Date(2026, 11, 27), "2026/2027", "ganjil", new Date(2026, 6, 1)],
  [new Date(2027, 3, 10), "2026/2027", "genap", new Date(2027, 0, 1)],
  [new Date(2027, 5, 30), "2026/2027", "genap", new Date(2027, 0, 1)],
  [new Date(2027, 6, 1), "2027/2028", "ganjil", new Date(2027, 6, 1)]
])("places %s in %s %s", (today, year, semester, start) => {
  expect([academicYearFor(today), semesterFor(today), semesterStartFor(today)]).toEqual([year, semester, start])
})

it("labels exam dates in Indonesian", () => {
  expect(["2026-12-07", "besok", " "].map((date) => formatExamDateLabel(date))).toEqual([
    "7 Desember 2026",
    "besok",
    ""
  ])
})

it.each([[undefined, []], ["https://public@example.ingest.sentry.io/1", ["signup", "generate", "print"]]])(
  "records funnel stages and forwards them only with a DSN (%s)",
  (dsn, forwarded) => {
    const stages: Array<FunnelStage> = ["signup", "generate", "print"]
    const local: Array<FunnelStage> = []
    const network: Array<FunnelStage> = []
    const sink = { dsn, append: (s: FunnelStage) => local.push(s), network: (s: FunnelStage) => network.push(s) }
    for (const stage of stages) recordFunnelStage(stage, sink)
    expect([local, network]).toEqual([stages, forwarded])
  }
)
