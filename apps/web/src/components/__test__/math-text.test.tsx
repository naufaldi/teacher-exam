import { render } from "@testing-library/react"
import { expect, it } from "vitest"
import { MathText } from "../math-text.js"

it.each([
  ["Nilai $\\frac{3}{4}$ bagian", ".katex", /^Nilai .* bagian$/],
  ["$$x^2 + y^2$$", ".katex-display", /x/],
  ["Hasil dari $5.678 + 3.421$ adalah ....", ".katex", /5/],
  ["Hasil dari $1824 \\div 12$ adalah ....", ".katex", /÷/],
  ["Hasil dari $124\times 36$", ".katex", /124\s*×\s*36/],
  ["rac{3}{5}", ".katex", /^(?!.*(?<![\\f])rac\{)/s]
])("renders %s without delimiters", (text, selector, shown) => {
  const { container } = render(<MathText text={text} />)
  expect(container.querySelector(selector)).not.toBeNull()
  expect(container.textContent).toMatch(shown)
  expect(container.textContent).not.toContain("$")
})

it("falls back to plain text for malformed LaTeX", () => {
  const { container } = render(<MathText text="Rumus $\\frac{3}{4" />)
  expect(container.textContent).toContain("3/4")
  expect(container.textContent).not.toContain("$")
})
