import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { apiOk, mockApiFailOnce } from "../../../lib/api-test-utils.js"
import { RenameExam } from "../rename-exam.js"

const patch = vi.hoisted(() => vi.fn())
vi.mock("../../../lib/api.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  api: { exams: { patch } }
}))

beforeEach(() => {
  patch.mockReset()
  patch.mockImplementation((_id: string, body: { title: string }) => apiOk(body))
})

function open() {
  const onRenamed = vi.fn()
  render(<RenameExam examId="e1" title="Lama" onRenamed={onRenamed} />)
  fireEvent.click(screen.getByRole("button", { name: "Ganti nama" }))
  return { onRenamed, input: screen.getByLabelText("Nama lembar") }
}

it("saves the trimmed title", async () => {
  const { input, onRenamed } = open()
  expect(input).toHaveValue("Lama")
  expect(input).toHaveAttribute("maxlength", "120")
  fireEvent.change(input, { target: { value: "  Baru " } })
  fireEvent.click(screen.getByRole("button", { name: "Simpan nama" }))
  await waitFor(() => expect(onRenamed).toHaveBeenCalledWith("Baru"))
  expect(patch).toHaveBeenCalledWith("e1", { title: "Baru" })
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
})

it("does not save a blank title", () => {
  const { input } = open()
  fireEvent.change(input, { target: { value: "  " } })
  expect(screen.getByRole("button", { name: "Simpan nama" })).toBeDisabled()
})

it("keeps the dialog open when saving fails", async () => {
  mockApiFailOnce(patch, new Error("gagal"))
  const { input, onRenamed } = open()
  fireEvent.change(input, { target: { value: "Baru" } })
  fireEvent.click(screen.getByRole("button", { name: "Simpan nama" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Gagal mengganti nama")
  expect(onRenamed).not.toHaveBeenCalled()
})
