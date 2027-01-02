import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vitest"
import { AnswerKeyCheckSelect } from "../answer-key-check-select.js"

it("offers the three answer key check modes and notes the extra time", async () => {
  const onChange = vi.fn()
  render(<AnswerKeyCheckSelect value="off" onChange={onChange} />)
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Tidak", "Sebagian soal", "Semua soal"])
  expect(screen.getByText(/menambah waktu/i)).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByLabelText("Cek kunci jawaban"), "always")
  expect(onChange).toHaveBeenCalledWith("always")
})
