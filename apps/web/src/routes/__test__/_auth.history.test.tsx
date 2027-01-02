import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import {
  apiError,
  button,
  click,
  deferred,
  type FakeApi,
  fill,
  offline,
  renderRoute,
  sequence
} from "../../__test__/render-route.js"
import { HistoryPagination } from "../../components/history/history-pagination.js"
import { makeExam, makeExamWithQuestions } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.history.js"
import { expectLocation, pickAction } from "./pages-fixtures.js"

const LIST = "GET /api/exams"
const draft = makeExam({ id: "d1", title: "Draft Lama", reviewMode: "slow", questionCount: 17 })
const final = makeExam({ id: "f1", title: "Ujian Final", status: "final" })
const share = { slug: "abc", publicUrlPath: "/share/abc", publishedAt: "2026-05-08T00:00:00.000Z" }

async function open(exams: Array<unknown>, api: FakeApi = {}) {
  const view = await renderRoute(Route, "/history", { [LIST]: exams, ...api })
  await screen.findByText("Semua lembar ujian Anda")
  return view
}

const titles = () => [...document.querySelectorAll("tbody tr")].map((row) => row.querySelector("button")?.textContent)
const rowOf = (title: string) => screen.getByText(title).closest("tr")!
const actionsOf = (title: string) =>
  [...rowOf(title).querySelectorAll("td:last-child button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)

describe("Riwayat", () => {
  it("retries a failed load and offers to generate from the empty state", async () => {
    const pending = deferred()
    const { router } = await renderRoute(Route, "/history", {
      [LIST]: sequence(pending.handler, apiError(500, "Server error"), [])
    })
    expect(screen.getByRole("status")).toBeInTheDocument()
    pending.resolve(apiError(429))
    await screen.findByText("Gagal memuat data")
    await click("Coba lagi")
    await screen.findByText("Server error")
    await click("Coba lagi")
    await screen.findByText("Belum ada lembar tersimpan")
    await click("Generate lembar pertama")
    await expectLocation(router, "/generate")
  })

  it("filters, searches and sorts sheets", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 27, 9) })
    await open([
      makeExam({ id: "1", title: "Agustus", grade: 4, createdAt: "2026-08-10T05:00:00.000Z" }),
      makeExam({ id: "2", title: "Desember", subject: "ipas", status: "final", createdAt: "2026-12-25T05:00:00.000Z" }),
      makeExam({ id: "3", title: "Maret", topics: ["Pecahan"], createdAt: "2026-03-02T05:00:00.000Z" })
    ])
    expect(screen.getByText("Desember 2026")).toBeInTheDocument()
    expect(screen.getByText(/Tahun Pelajaran 2026\/2027/)).toBeInTheDocument()
    expect(titles()).toEqual(["Desember", "Agustus", "Maret"])
    fill("Urutkan", "terlama")
    expect(titles()).toEqual(["Maret", "Agustus", "Desember"])
    fill("Urutkan", "judul")
    expect(titles()).toEqual(["Agustus", "Desember", "Maret"])

    const cases: Array<[string, string, Array<string>]> = [
      ["Filter mata pelajaran", "ipas", ["Desember"]],
      ["Filter kelas", "4", ["Agustus"]],
      ["Filter periode", "this_semester", ["Desember", "Agustus"]],
      ["Filter periode", "7d", ["Desember"]],
      ["Filter periode", "30d", ["Desember"]]
    ]
    for (const [label, value, expected] of cases) {
      fill(label, value)
      expect(titles()).toEqual(expected)
      await click("Reset filter")
    }
    await click("Final")
    expect(titles()).toEqual(["Desember"])
    await click("Semua")

    const search = screen.getByPlaceholderText("Cari judul atau topik…")
    fireEvent.change(search, { target: { value: "pecahan" } })
    expect(titles()).toEqual(["Maret"])
    fireEvent.change(search, { target: { value: "tidak ada" } })
    expect(screen.getByText("Tidak ada lembar yang cocok")).toBeInTheDocument()
    fireEvent.click(screen.getAllByText("Reset filter")[1]!)
    expect(titles()).toHaveLength(3)
  })

  it("offers actions per status and keeps them on small screens", async () => {
    const { router } = await open([draft, final])
    expect(actionsOf("Draft Lama")).toEqual(["Edit", "Duplikat", "Aksi lain"])
    expect(actionsOf("Ujian Final")).toEqual(["Preview", "Koreksi", "Bagikan", "Aksi lain"])
    expect(within(rowOf("Ujian Final")).getByText("Final")).toBeInTheDocument()
    expect(within(rowOf("Ujian Final")).getByText("—")).toBeInTheDocument()
    expect(within(rowOf("Ujian Final")).getByText("Ulangan Harian · Topik A")).toBeInTheDocument()
    expect(screen.getByText("Aksi").closest("th")).not.toHaveClass("hidden")
    expect(screen.getAllByLabelText("Aksi lain")[0]!.closest("td")).not.toHaveClass("hidden")

    await click("Aksi lain", rowOf("Draft Lama"))
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Buat lagi dengan pengaturan ini",
      "Hapus lembar"
    ])
    fireEvent.click(screen.getByRole("menuitem", { name: "Buat lagi dengan pengaturan ini" }))
    await expectLocation(router, "/generate?from=d1")
  })

  it("opens the online exam of a final sheet", async () => {
    const { router } = await open([final])
    await pickAction("Ujian online")
    await expectLocation(router, "/ujian-online/f1")
  })

  it.each([
    ["Edit", "/review?examId=d1&mode=slow"],
    ["Draft Lama", "/review?examId=d1&mode=slow"],
    ["Koreksi", "/correction/f1"]
  ])("%s opens %s", async (name, href) => {
    const { router } = await open([draft, final])
    await click(name)
    await expectLocation(router, href)
  })

  it("previews final sheets and ignores a preview that finishes after closing", async () => {
    const late = deferred()
    const { router, sent } = await open([final, makeExam({ id: "f2", title: "Kosong", status: "final" })], {
      "GET /api/exams/f1": sequence(late.handler, apiError(500, "Gagal buka"), makeExamWithQuestions(["A"])),
      "GET /api/exams/f2": makeExamWithQuestions("f2", { questionCount: 1 })
    })
    const close = () => fireEvent.click(screen.getAllByRole("button", { name: "Tutup" })[0]!)
    await click("Ujian Final")
    await screen.findByRole("dialog")
    close()
    await click("Kosong")
    await screen.findByText("Belum ada soal diterima.")
    await act(async () => late.resolve(makeExamWithQuestions(["A"])))
    expect(screen.getByText("Belum ada soal diterima.")).toBeInTheDocument()
    expect(sent("GET /api/exams/f2")).toHaveLength(1)
    close()

    await click("Ujian Final")
    await screen.findByText("Gagal buka")
    close()
    await click("Preview", rowOf("Ujian Final"))
    await screen.findByText("Soal 1")
    expect(router.state.location.pathname).toBe("/history")
    await click("Buka halaman cetak")
    await expectLocation(router, "/preview?examId=f1")
  })

  it("renames a sheet and keeps its question count", async () => {
    const PATCH = "PATCH /api/exams/d1"
    const { sent } = await open([draft], {
      [PATCH]: sequence(apiError(500), makeExam({ id: "d1", title: "Baru" }))
    })
    await click("Ganti nama")
    const input = screen.getByLabelText("Nama lembar")
    expect(input).toHaveValue("Draft Lama")
    expect(input).toHaveAttribute("maxlength", "120")
    fill("Nama lembar", "  ")
    expect(button("Simpan nama")).toBeDisabled()
    fill("Nama lembar", "  Baru ")
    await click("Simpan nama")
    expect(await screen.findByRole("alert")).toHaveTextContent("Gagal mengganti nama")
    expect(titles()).toEqual(["Draft Lama"])
    await click("Simpan nama")
    await screen.findByText("Baru")
    expect(sent(PATCH)).toEqual([{ title: "Baru" }, { title: "Baru" }])
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByText("17")).toBeInTheDocument()
  })

  it("deletes only the confirmed sheet", async () => {
    const REMOVE = "DELETE /api/exams/d1"
    const { sent } = await open([draft, final], { [REMOVE]: sequence(apiError(500, "Terkunci"), undefined) })
    await pickAction("Hapus lembar", rowOf("Draft Lama"))
    await screen.findByText("Hapus lembar ini?")
    await click("Batal")
    expect(sent(REMOVE)).toHaveLength(0)
    await pickAction("Hapus lembar", rowOf("Draft Lama"))
    await click("Ya, Hapus")
    await screen.findByText("Terkunci")
    await pickAction("Hapus lembar", rowOf("Draft Lama"))
    await click("Ya, Hapus")
    await screen.findByText("Lembar berhasil dihapus")
    expect(titles()).toEqual(["Ujian Final"])
  })

  it("shares, copies and revokes a public link", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } })
    const UNSHARE = "POST /api/exams/f1/unshare"
    const { sent } = await open([final], {
      "POST /api/exams/f1/share": sequence(offline, share),
      [UNSHARE]: undefined
    })
    const url = `${window.location.origin}/share/abc`
    await click("Bagikan")
    await screen.findByText("Gagal membuat link publik")
    await click("Bagikan")
    const dialog = await screen.findByRole("dialog", { name: "Bagikan lembar" })
    expect(dialog).toHaveTextContent("Ujian Final")
    expect(screen.getByText("Kirim lewat WhatsApp")).toHaveAttribute(
      "href",
      `https://wa.me/?text=${encodeURIComponent(url)}`
    )
    await click("Salin link")
    await screen.findByText("Gagal menyalin link")
    await click("Salin link")
    await screen.findByText("Link publik berhasil disalin")
    expect(writeText).toHaveBeenCalledWith(url)
    await click("Nonaktifkan link")
    await screen.findByText("Link publik dinonaktifkan")
    expect(sent(UNSHARE)).toHaveLength(1)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("duplicates a sheet as a draft after confirmation", async () => {
    const pending = deferred()
    const { router, sent } = await open([final], {
      "POST /api/exams/f1/duplicate": sequence(offline, pending.handler)
    })
    await pickAction("Duplikat sebagai draft")
    await click("Batal")
    expect(screen.queryByRole("dialog")).toBeNull()
    await pickAction("Duplikat sebagai draft")
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Ujian Final (salinan)")
    expect(dialog).toHaveTextContent("Bahasa Indonesia · Kelas 5")
    expect(dialog).toHaveTextContent("Topik A")
    await click("Duplikat", dialog)
    await screen.findByText("Gagal menduplikat lembar")
    expect(router.state.location.pathname).toBe("/history")
    await click("Duplikat", dialog)
    expect(button("Menduplikat…", dialog)).toBeDisabled()
    pending.resolve(makeExam({ id: "copy", reviewMode: "slow" }))
    await expectLocation(router, "/review?examId=copy&mode=slow")
    expect(sent(LIST)).toHaveLength(1)
  })

  it("pages through sheets", async () => {
    await open(Array.from({ length: 9 }, (_, i) => makeExam({ id: `e${i}`, title: `Lembar ${i}` })))
    expect(titles()).toHaveLength(8)
    expect(button("Sebelumnya")).toBeDisabled()
    await click("Berikutnya")
    expect(titles()).toEqual(["Lembar 8"])
    expect(button("Berikutnya")).toBeDisabled()
    await click("Sebelumnya")
    await click("2")
    fill("Per halaman", "16")
    expect(titles()).toHaveLength(9)
  })

  it.each([
    [1, 0, "1"],
    [2, 80, "1 2 3 4 5 … 10"],
    [6, 80, "1 … 5 6 7 … 10"],
    [9, 80, "1 … 6 7 8 9 10"]
  ])("shows page numbers around page %i of %i sheets", (page, totalItems, expected) => {
    const { container } = render(
      <HistoryPagination
        page={page}
        pageSize={8}
        totalItems={totalItems}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
      />
    )
    const pages = [...container.querySelectorAll("button, span")].map((node) => node.textContent)
    expect(pages.slice(1, -1).join(" ")).toBe(expected)
  })
})
