import { describe, expect, test } from "vitest"
import { formatPointsPerQuestion } from "../points"

describe("formatPointsPerQuestion", () => {
  test("20 soal → 5 poin (100 total)", () => {
    expect(formatPointsPerQuestion(20)).toBe("5")
  })

  test("25 soal → 4 poin (100 total)", () => {
    expect(formatPointsPerQuestion(25)).toBe("4")
  })

  test("50 soal → 2 poin (100 total)", () => {
    expect(formatPointsPerQuestion(50)).toBe("2")
  })

  test("30 soal → exact 100/30 poin (100 total)", () => {
    expect(formatPointsPerQuestion(30)).toBe("100/30")
  })

  test("40 soal → exact 100/40 poin (100 total)", () => {
    expect(formatPointsPerQuestion(40)).toBe("100/40")
  })
})
