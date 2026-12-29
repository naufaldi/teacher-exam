import { Progress } from "@teacher-exam/ui"
import { render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { GenerateProgressDialog } from "../generate-progress-dialog"

it("announces generation progress from zero to completion without treating zero as unknown", () => {
  const { rerender } = render(<GenerateProgressDialog open progress={0} totalSoal={20} />)
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0")

  rerender(<GenerateProgressDialog open progress={45} totalSoal={20} />)
  expect(screen.getByRole("progressbar", { name: "Membuat lembar ujian Anda" })).toHaveAttribute("aria-valuenow", "45")

  rerender(<GenerateProgressDialog open progress={100} totalSoal={20} />)
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100")

  rerender(<Progress value={null} />)
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow")
})
