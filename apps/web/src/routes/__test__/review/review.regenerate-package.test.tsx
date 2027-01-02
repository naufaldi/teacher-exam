import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it } from "vitest"
import { mockNavigate, renderReviewPage, seedReviewLoader, setReviewSearch } from "./setup.js"

it("regenerating the package opens Generate with the same settings and keeps the draft", async () => {
  const user = userEvent.setup()
  setReviewSearch({ mode: "fast", examId: "exam_regen" })
  await seedReviewLoader("exam_regen")
  renderReviewPage()

  await user.click(screen.getByRole("button", { name: "Regenerate" }))
  const dialog = within(await screen.findByRole("alertdialog"))
  expect(dialog.getByText(/tetap tersimpan di Riwayat/)).toBeInTheDocument()
  expect(dialog.queryByText(/dibuang|hilang/)).not.toBeInTheDocument()

  await user.click(dialog.getByRole("button", { name: "Regenerate paket" }))
  expect(mockNavigate).toHaveBeenCalledWith({ to: "/generate", search: { from: "exam_regen" } })
})
