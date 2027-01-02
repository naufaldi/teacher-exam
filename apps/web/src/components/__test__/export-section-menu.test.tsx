import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiClientError, NetworkClientError } from "../../lib/api-errors.js"
import { installFunnelSink, resetFunnelSink } from "../../lib/sentry-client.js"
import { makeMcqSingle, makeTrueFalse } from "../../test/fixtures/exam.js"
import { ExportSectionMenu } from "../export-section-menu.js"

type Props = ComponentProps<typeof ExportSectionMenu>
const FORMATS = ["PDF", "DOCX", "Cetak"]
const WARNING = /Berisi kunci jawaban/
const trigger = () => screen.getByRole("button", { name: "Unduh / Cetak" })
const open = () => fireEvent.click(trigger())
const radio = (label: string) => screen.getByLabelText(label)
const action = (format: string) => within(screen.getByRole("dialog")).getByRole("button", { name: new RegExp(format) })
const scope = () => document.body.dataset["printScope"]
const table = (kind: string) => document.querySelector<HTMLElement>(`[data-print-section="${kind}"]`)

async function run(format: string, label?: string) {
  await act(async () => open())
  if (label) fireEvent.click(radio(label))
  await act(async () => fireEvent.click(action(format)))
}

function setup(overrides: Partial<Props> = {}) {
  const onExport = vi.fn<Props["onExport"]>(() => Promise.resolve())
  const sheet = { questions: [makeMcqSingle(1, "c"), makeTrueFalse(2)], subjectLabel: "Matematika", grade: 5 }
  const props: Props = { activeTab: "semua", hasPembahasan: true, onExport, sheet, ...overrides }
  const view = render(<ExportSectionMenu {...props} />)
  return { onExport, update: (next: Partial<Props>) => view.rerender(<ExportSectionMenu {...props} {...next} />) }
}

beforeEach(() => {
  vi.spyOn(window, "print").mockImplementation(() => {})
})

afterEach(() => {
  window.dispatchEvent(new Event("afterprint"))
  delete document.body.dataset["printScope"]
  resetFunnelSink()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("ExportSectionMenu", () => {
  it.each([
    ["Soal", "soal", "soal", false],
    ["Lembar Jawaban", "lembar_jawaban", "lj", false],
    ["Soal + Lembar Jawaban", "soal_lembar_jawaban", "siswa", false],
    ["Kunci", "kunci", "kunci", true],
    ["Pembahasan", "pembahasan", "pembahasan", true],
    ["Kisi-kisi", "kisi_kisi", "kisi", false],
    ["Kartu soal", "kartu_soal", "kartu", true]
  ])("exports and prints only %s, naming any answer key", async (label, variant, printScope, hasKey) => {
    const { onExport } = setup()
    open()
    expect(screen.getAllByRole("radio")).toHaveLength(7)
    fireEvent.click(radio(label))
    expect(FORMATS.map((format) => /kunci/i.test(action(format).textContent ?? ""))).toEqual(FORMATS.map(() => hasKey))
    expect(screen.queryByText(WARNING) !== null).toBe(hasKey)
    fireEvent.click(action("Cetak"))
    expect(scope()).toBe(printScope)

    await run("PDF", label)
    await run("DOCX", label)
    expect(onExport.mock.calls).toEqual([["pdf", variant], ["docx", variant]])
  })

  it("keeps the print scope until printing ends", async () => {
    vi.useFakeTimers()
    setup()
    await run("Cetak")
    expect(scope()).toBe("soal")
    act(() => vi.advanceTimersByTime(550))
    expect(window.print).toHaveBeenCalledTimes(1)
    expect(scope()).toBe("soal")
    window.dispatchEvent(new Event("afterprint"))
    expect(scope()).toBeUndefined()
  })

  it.each(
    [
      ["semua", "Soal"],
      ["soal", "Soal"],
      ["lj", "Lembar Jawaban"],
      ["kunci", "Kunci"],
      ["pembahasan", "Pembahasan"]
    ] as const
  )("preselects the part for the %s tab on every opening", (activeTab, label) => {
    setup({ activeTab })
    open()
    expect(radio(label)).toBeChecked()
    fireEvent.click(radio("Kisi-kisi"))
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    open()
    expect(radio(label)).toBeChecked()
  })

  it("blocks pembahasan with an explanation until it exists", () => {
    const { update } = setup({ activeTab: "pembahasan", hasPembahasan: false })
    open()
    expect(radio("Pembahasan")).toBeChecked()
    expect(radio("Pembahasan")).toBeDisabled()
    expect(radio("Pembahasan")).toHaveAccessibleDescription(/pembahasan belum tersedia/i)
    for (const format of FORMATS) expect(action(format)).toBeDisabled()
    update({ hasPembahasan: true })
    expect(action("PDF")).toBeEnabled()
  })

  it("renders kisi-kisi and kartu soal tables only for printing", async () => {
    setup()
    expect(table("kisi")).toBeNull()
    await run("Cetak", "Kisi-kisi")
    expect(table("kisi")).toHaveTextContent(/Matematika — Kelas 5 SD.*Pilihan gandasedangTeks Narasi/)
    expect(within(table("kisi")!).queryByText("Kunci")).toBeNull()
    await run("Cetak", "Kartu soal")
    expect(["C", "B, S, B"].map((key) => within(table("kartu")!).getByText(key))).toHaveLength(2)
  })

  it("records the print funnel stage locally for every format", async () => {
    const [append, network] = [vi.fn(), vi.fn()]
    installFunnelSink({ dsn: undefined, append, network })
    setup()
    for (const format of FORMATS) await run(format)
    expect(append.mock.calls.map(([stage]) => stage)).toEqual(["print", "print", "print"])
    expect(network).not.toHaveBeenCalled()
  })

  it("shows a busy state while the file is prepared", async () => {
    let finish = () => {}
    setup({ onExport: () => new Promise<void>((resolve) => (finish = resolve)) })
    await run("PDF")
    expect(screen.getByRole("button", { name: "Mengekspor..." })).toBeDisabled()
    finish()
    await waitFor(() => expect(trigger()).toBeEnabled())
  })

  it.each([
    [
      "PDF",
      new ApiClientError({ message: "Berkas gagal dibuat.", code: "EXPORT_FAILED", status: 502 }),
      "Berkas gagal dibuat."
    ],
    ["DOCX", new NetworkClientError({ message: "Failed to fetch" }), "Periksa koneksi internet lalu coba lagi."],
    ["PDF", new Error(""), "Coba lagi sebentar lagi."]
  ])("explains a failed %s download", async (format, error, reason) => {
    setup({ onExport: () => Promise.reject(error) })
    await run(format)
    expect(screen.getByRole("alert")).toHaveTextContent(`Gagal mengunduh ${format} Soal. ${reason}`)
  })
})
