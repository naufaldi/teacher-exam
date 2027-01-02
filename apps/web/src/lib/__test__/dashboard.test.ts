import type { CurriculumCatalogResponse } from "@teacher-exam/shared"
import { expect, it } from "vitest"
import { makeCatalogItem } from "../../routes/__test__/pages-fixtures.js"
import { makeExam, type MakeExamOptions } from "../../test/fixtures/exam.js"
import {
  formatAcademicPeriod,
  generateCardDescription,
  heroCurriculumParagraph,
  resolveTipsContext
} from "../dashboard-copy.js"
import { computeWeeklyActivity } from "../dashboard-selectors.js"

const catalog = (...items: Array<unknown>) => items as unknown as CurriculumCatalogResponse

it.each([
  [new Date(2026, 5, 29), "Tahun Pelajaran 2025/2026 · Semester 2"],
  [new Date(2026, 9, 15), "Tahun Pelajaran 2026/2027 · Semester 1"]
])("labels the academic period of %s", (date, expected) => {
  expect(formatAcademicPeriod(date)).toBe(expected)
})

it("describes only the ready part of the catalog", () => {
  const items = catalog(
    makeCatalogItem("bahasa_inggris", [2], "missing"),
    makeCatalogItem("ipas", [3]),
    makeCatalogItem("matematika", [5, 6]),
    makeCatalogItem("bahasa_indonesia", [1])
  )
  expect(heroCurriculumParagraph(items)).toContain("untuk Bahasa Indonesia, IPAS, dan Matematika (Kelas 1–6).")
  expect(generateCardDescription(items)).toContain("3 mapel siap generate untuk Kelas 1–6.")
  expect(heroCurriculumParagraph(items.slice(1, 2))).toContain("untuk IPAS (Kelas 3).")
  expect(heroCurriculumParagraph([])).toContain("terpasang otomatis untuk Kelas 1–6.")
  expect(resolveTipsContext(items, null)).toEqual({ subject: "ipas", grade: 3 })
  expect(resolveTipsContext(items, { subject: "matematika", grade: 5 })).toEqual({ subject: "matematika", grade: 5 })
  expect(resolveTipsContext([], null)).toEqual({ subject: "bahasa_indonesia", grade: 5 })
})

const NOW = new Date(2026, 3, 24, 12)
const day = (date: number) => new Date(2026, 3, date, 10).toISOString()
const OLD = day(1)

it.each<[MakeExamOptions, Array<number>]>([
  [{}, [0, 0, 0, 0, 0, 0, 0]],
  [{ createdAt: day(17) }, [0, 0, 0, 0, 0, 0, 0]],
  [{ createdAt: day(24), updatedAt: day(24) }, [0, 0, 0, 0, 0, 0, 1]],
  [{ createdAt: day(18), updatedAt: day(22) }, [1, 0, 0, 0, 1, 0, 0]],
  [{ bankedAt: day(23) }, [0, 0, 0, 0, 0, 1, 0]],
  [{ publishedAt: day(22) }, [0, 0, 0, 0, 1, 0, 0]]
])("counts weekly activity once per sheet and day (%#)", (dates, counts) => {
  const { days, uniqueSheetCount } = computeWeeklyActivity(
    [makeExam({ createdAt: OLD, updatedAt: OLD, ...dates })],
    NOW
  )
  expect(days.map((d) => d.count)).toEqual(counts)
  expect(uniqueSheetCount).toBe(Math.max(...counts))
})

it("labels the week ending today and sums sheets per day", () => {
  const exams = [makeExam({ createdAt: day(24) }), makeExam({ createdAt: day(24) })]
  const { days, uniqueSheetCount } = computeWeeklyActivity(exams, NOW)
  expect(days.map((d) => d.day).join(" ")).toBe("Sab Min Sen Sel Rab Kam Jum")
  expect(days[0]).toMatchObject({ variant: "default" })
  expect(days[6]).toEqual({ day: "Jum", count: 2, variant: "secondary" })
  expect(uniqueSheetCount).toBe(2)
})
