import { Progress } from "@teacher-exam/ui"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { GenerateProgressDialog } from "../generate-progress-dialog.js"
import { TopicMultiSelect } from "../topic-multi-select.js"

it.each([
  [0, "0% selesai", 0, 0],
  [55, "55% selesai", 15, 1],
  [99, "Menunggu AI…", 30, 3],
  [100, "Menyiapkan halaman review...", 30, 4]
])("shows generation progress at %i%%", (progress, status, count, done) => {
  render(<GenerateProgressDialog open progress={progress} totalSoal={30} phaseLabel="Fase A" />)
  const dialog = screen.getByRole("dialog")
  expect(dialog).toHaveTextContent("CP Fase A")
  expect(dialog).toHaveTextContent(status)
  expect(dialog).toHaveTextContent(`Soal ${count} / 30 dibuat`)
  expect(screen.getByRole("progressbar", { name: "Membuat lembar ujian Anda" })).toHaveAttribute(
    "aria-valuenow",
    String(progress)
  )
  expect(dialog.querySelectorAll(".line-through")).toHaveLength(done)
})

it("leaves unknown progress unannounced", () => {
  render(<Progress value={null} />)
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow")
})

it("does not claim curriculum analysis for PDF-only generation (#233)", () => {
  render(<GenerateProgressDialog open progress={5} totalSoal={20} phaseLabel="Fase C" sourceMode="pdf_guru" />)
  const dialog = screen.getByRole("dialog")
  expect(dialog).toHaveTextContent("Menganalisis materi PDF")
  expect(dialog).not.toHaveTextContent(/Capaian Pembelajaran|CP Fase/)
})

it("removes topics and enforces the topic limit", () => {
  const onChange = vi.fn()
  render(
    <TopicMultiSelect
      options={["Puisi", "Cerpen", "Pantun"]}
      selected={["Puisi", "Cerpen"]}
      maxItems={2}
      onChange={onChange}
    />
  )
  fireEvent.click(screen.getByLabelText("Hapus topik: Puisi"))
  fireEvent.click(screen.getByRole("combobox"))
  expect(screen.getByText("Maksimal 2 topik dipilih.")).toBeInTheDocument()
  fireEvent.click(screen.getByText("Pantun"))
  fireEvent.click(screen.getByRole("option", { name: "Cerpen" }))
  expect(onChange.mock.calls).toEqual([[["Cerpen"]], [["Puisi"]]])
})
