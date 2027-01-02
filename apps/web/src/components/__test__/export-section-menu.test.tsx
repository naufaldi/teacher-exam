import { type FunnelSink, type FunnelStage } from "@teacher-exam/shared/funnel"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiClientError, NetworkClientError } from "../../lib/api-errors.js"
import { installFunnelSink, resetFunnelSink } from "../../lib/sentry-client.js"
import { makeMcqSingle, makeTrueFalse } from "../../test/fixtures/exam.js"
import { ExportSectionMenu } from "../export-section-menu.js"

const TRIGGER = "Unduh / Cetak"

const PARTS = [
  { label: "Soal", variant: "soal", scope: "soal", hasKey: false },
  { label: "Lembar Jawaban", variant: "lembar_jawaban", scope: "lj", hasKey: false },
  { label: "Soal + Lembar Jawaban", variant: "soal_lembar_jawaban", scope: "siswa", hasKey: false },
  { label: "Kunci", variant: "kunci", scope: "kunci", hasKey: true },
  { label: "Pembahasan", variant: "pembahasan", scope: "pembahasan", hasKey: true },
  { label: "Kisi-kisi", variant: "kisi_kisi", scope: "kisi", hasKey: false },
  { label: "Kartu soal", variant: "kartu_soal", scope: "kartu", hasKey: true }
] as const

function setup(overrides: Partial<ComponentProps<typeof ExportSectionMenu>> = {}) {
  const onExport = vi.fn(() => Promise.resolve())
  const props: ComponentProps<typeof ExportSectionMenu> = {
    activeTab: "semua",
    hasPembahasan: true,
    onExport,
    sheet: { questions: [makeMcqSingle(1, "c"), makeTrueFalse(2)], subjectLabel: "Matematika", grade: 5 },
    ...overrides
  }
  const user = userEvent.setup()
  const view = render(<ExportSectionMenu {...props} />)
  const open = () => user.click(screen.getByRole("button", { name: TRIGGER }))
  const radio = (label: string) => screen.getByRole("radio", { name: label })
  const action = (format: "PDF" | "DOCX" | "Cetak") =>
    within(screen.getByRole("dialog")).getByRole("button", { name: new RegExp(format) })
  return { ...view, action, onExport, open, props, radio, user }
}

beforeEach(() => {
  vi.spyOn(window, "print").mockImplementation(() => {})
})

afterEach(() => {
  window.dispatchEvent(new Event("afterprint"))
  delete document.body.dataset["printScope"]
  resetFunnelSink()
  vi.restoreAllMocks()
})

describe("ExportSectionMenu", () => {
  it("offers every part of the sheet in one menu", async () => {
    const { open, radio } = setup()
    await open()

    expect(screen.getAllByRole("radio")).toHaveLength(PARTS.length)
    for (const part of PARTS) expect(radio(part.label)).toBeEnabled()
  })

  it.each(PARTS)("exports $label as PDF and DOCX", async ({ label, variant }) => {
    const { action, onExport, open, radio, user } = setup()

    for (const [format, value] of [["PDF", "pdf"], ["DOCX", "docx"]] as const) {
      await open()
      await user.click(radio(label))
      await user.click(action(format))
      expect(onExport).toHaveBeenLastCalledWith(value, variant)
    }
  })

  it.each(PARTS)("prints only $label", async ({ label, scope }) => {
    const { action, open, radio, user } = setup()
    await open()
    await user.click(radio(label))
    await user.click(action("Cetak"))

    expect(document.body.dataset["printScope"]).toBe(scope)
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1))
  })

  it.each(PARTS)("names the key in every $label action only when it is included", async ({ hasKey, label }) => {
    const { action, open, radio, user } = setup()
    await open()
    await user.click(radio(label))

    for (const format of ["PDF", "DOCX", "Cetak"] as const) {
      expect(/kunci/i.test(action(format).textContent ?? "")).toBe(hasKey)
    }
  })

  it.each(
    [
      ["semua", "Soal"],
      ["soal", "Soal"],
      ["lj", "Lembar Jawaban"],
      ["kunci", "Kunci"],
      ["pembahasan", "Pembahasan"]
    ] as const
  )("preselects the part for the %s tab", async (activeTab, label) => {
    const { open, radio } = setup({ activeTab })
    await open()
    expect(radio(label)).toBeChecked()
  })

  it("follows the active tab again after a manual pick", async () => {
    const { open, props, radio, rerender, user } = setup()
    await open()
    await user.click(radio("Kisi-kisi"))
    await user.keyboard("{Escape}")

    rerender(<ExportSectionMenu {...props} activeTab="lj" />)
    await open()
    expect(radio("Lembar Jawaban")).toBeChecked()
  })

  it("disables pembahasan with an explanation until it exists", async () => {
    const { open, radio } = setup({ hasPembahasan: false })
    await open()

    expect(radio("Pembahasan")).toBeDisabled()
    expect(radio("Pembahasan")).toHaveAccessibleDescription(/pembahasan belum tersedia/i)
    expect(screen.getByText(/pembahasan belum tersedia/i)).toBeVisible()
  })

  it("blocks every action on the pembahasan tab until pembahasan exists", async () => {
    const { action, open, props, radio, rerender } = setup({ activeTab: "pembahasan", hasPembahasan: false })
    await open()

    expect(radio("Pembahasan")).toBeChecked()
    for (const format of ["PDF", "DOCX", "Cetak"] as const) expect(action(format)).toBeDisabled()

    rerender(<ExportSectionMenu {...props} hasPembahasan />)
    expect(action("PDF")).toBeEnabled()
  })

  it("renders kisi-kisi and kartu soal tables only for printing", async () => {
    const { action, open, radio, user } = setup()
    expect(screen.queryByText("KISI-KISI")).not.toBeInTheDocument()

    await open()
    await user.click(radio("Kisi-kisi"))
    await user.click(action("Cetak"))
    const kisi = document.querySelector<HTMLElement>("[data-print-section=\"kisi\"]")!
    expect(kisi).toHaveTextContent("Matematika — Kelas 5 SD")
    expect(kisi).toHaveTextContent("Pilihan ganda")
    expect(kisi).toHaveTextContent("sedang")
    expect(kisi).toHaveTextContent("Teks Narasi")
    expect(within(kisi).queryByText("Kunci")).not.toBeInTheDocument()

    await open()
    await user.click(radio("Kartu soal"))
    await user.click(action("Cetak"))
    const kartu = document.querySelector<HTMLElement>("[data-print-section=\"kartu\"]")!
    expect(within(kartu).getByText("C")).toBeInTheDocument()
    expect(within(kartu).getByText("B, S, B")).toBeInTheDocument()
  })

  it("records the print funnel stage for every format", async () => {
    const stages: Array<FunnelStage> = []
    const networkStages: Array<FunnelStage> = []
    const sink: FunnelSink = {
      dsn: undefined,
      append: (stage) => stages.push(stage),
      network: (stage) => networkStages.push(stage)
    }
    installFunnelSink(sink)
    const { action, open, user } = setup()

    for (const format of ["Cetak", "PDF", "DOCX"] as const) {
      await open()
      await user.click(action(format))
    }

    expect(stages).toEqual(["print", "print", "print"])
    expect(networkStages).toEqual([])
  })

  it("shows a busy state while the file is prepared", async () => {
    let finish = () => {}
    const { action, open, user } = setup({
      onExport: () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    })
    await open()
    await user.click(action("PDF"))

    expect(screen.getByRole("button", { name: "Mengekspor..." })).toBeDisabled()
    finish()
    expect(await screen.findByRole("button", { name: TRIGGER })).toBeEnabled()
  })

  it("tells the teacher why a download failed", async () => {
    const onExport = vi.fn()
      .mockRejectedValueOnce(
        new ApiClientError({ message: "Berkas gagal dibuat.", code: "EXPORT_FAILED", status: 502 })
      )
      .mockRejectedValueOnce(new NetworkClientError({ message: "Failed to fetch" }))
    const { action, open, user } = setup({ onExport })

    await open()
    await user.click(action("PDF"))
    expect(await screen.findByRole("alert")).toHaveTextContent("Gagal mengunduh PDF Soal. Berkas gagal dibuat.")

    await open()
    await user.click(action("DOCX"))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal mengunduh DOCX Soal. Periksa koneksi internet lalu coba lagi."
    )
  })
})
