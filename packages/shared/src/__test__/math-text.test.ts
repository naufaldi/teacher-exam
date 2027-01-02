import { expect, it } from "vitest"
import { formatMathFallbackPlain } from "../format-math-fallback.js"
import { parseMathText } from "../parse-math-text.js"
import { detectBrokenMatematikaLatex, repairMatematikaLatexInText } from "../repair-matematika-latex.js"

it("splits inline and display math from text and leaves an unclosed delimiter as text", () => {
  expect(parseMathText("Nilai $\\frac{3}{4}$ bagian")).toEqual([
    { _tag: "text", value: "Nilai " },
    { _tag: "math", value: "\\frac{3}{4}", displayMode: false, raw: "$\\frac{3}{4}$" },
    { _tag: "text", value: " bagian" }
  ])
  expect(parseMathText("$$x^2$$")).toEqual([{ _tag: "math", value: "x^2", displayMode: true, raw: "$$x^2$$" }])
  expect(parseMathText("Rumus $\\frac{3}{4}")).toEqual([
    { _tag: "text", value: "Rumus " },
    { _tag: "text", value: "$\\frac{3}{4}" }
  ])
})

it.each([
  ["1.824 \\div 12", "1.824 ÷ 12"],
  ["256 \\times 34", "256 × 34"],
  ["\\frac{3}{4}", "3/4"],
  ["\\frac{3}{4", "3/4"],
  ["$5.678 + 3.421$", "5.678 + 3.421"]
])("writes %s as plain text", (latex, plain) => expect(formatMathFallbackPlain(latex)).toBe(plain))

it.each([
  ["Hasil $124 imes 36$ adalah", "Hasil $124 \\times 36$ adalah"],
  ["Hasil $124\times 36$ adalah", "Hasil $124 \\times 36$ adalah"],
  ["Nilai $rac{3}{4}$ bagian", "Nilai $\\frac{3}{4}$ bagian"],
  ["Akar $qrt{16}$", "Akar $\\sqrt{16}$"],
  ["Hasil $1824 div 12$ adalah", "Hasil $1824 \\div 12$ adalah"],
  ["Hasil $124 \\times 36$ dan $\\frac{3}{4}$", "Hasil $124 \\times 36$ dan $\\frac{3}{4}$"],
  ["rac{3}{5}", "$\\frac{3}{5}$"],
  ["sisa rac{2}{5} kue", "sisa $\\frac{2}{5}$ kue"]
])("repairs %j", (broken, fixed) => expect(repairMatematikaLatexInText(broken)).toBe(fixed))

it("detects broken LaTeX inside and outside delimiters", () => {
  expect(detectBrokenMatematikaLatex("Hasil dari $124 imes 36$")).toContain("imes → \\times")
  expect(detectBrokenMatematikaLatex("rac{3}{5}")).toContain("rac{ → \\frac{")
  expect(detectBrokenMatematikaLatex("Hasil dari $124 \\times 36$")).toEqual([])
})
