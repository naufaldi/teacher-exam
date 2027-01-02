import { screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { renderRoute } from "../../__test__/render-route"
import { Route } from "../_auth.help.notasi-matematika"

it("compares broken and correct notation on flat cards", async () => {
  const { container } = await renderRoute(Route, "/help/notasi-matematika")
  await screen.findByRole("heading", { name: /panduan notasi matematika/i })
  for (const text of [/Jika pratinjau menampilkan/, "Salah", "Benar"]) expect(screen.getByText(text)).toBeVisible()
  for (const name of ["Simbol", "Tulis"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument()
  expect(container.querySelector("[style*=\"rotate\"]")).toBeNull()

  const correct = container.querySelector(".border-success-border .overflow-x-auto")!
  expect(correct.querySelector(".katex")).not.toBeNull()
  expect(correct.textContent).toMatch(/124\s*×\s*36/)
  expect(correct.textContent).not.toMatch(/\bimes\b/i)
  const wrong = container.querySelector(".border-danger-border .overflow-x-auto")!.textContent
  expect(wrong).toMatch(/\bimes\b/i)
  expect(wrong).not.toMatch(/124\s*×\s*36/)
})
