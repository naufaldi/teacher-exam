import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, click, deferred, type FakeApi, mockApi, renderRoute, sequence } from "../../__test__/render-route.js"
import { makeExam } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.dashboard.js"
import { expectLocation, lastQuery, makeCatalogItem, pickAction, TIPS } from "./pages-fixtures.js"

const LIST = "GET /api/exams"
const CATALOG = "GET /api/curriculum/catalog"
const TIPS_ROUTE = "GET /api/curriculum/tips"
const catalog = [makeCatalogItem("bahasa_indonesia"), makeCatalogItem("matematika")]
const final = makeExam({ id: "f1", title: "Ujian Final", status: "final", subject: "matematika", grade: 6 })
const draft = makeExam({ id: "d1", title: "Draft Baru", subject: "ipas", topics: ["Air", "Api", "Tanah"] })

const open = (exams: unknown, api: FakeApi = {}) =>
  renderRoute(Route, "/dashboard", { [LIST]: exams, [CATALOG]: catalog, [TIPS_ROUTE]: TIPS, ...api }, {
    context: { user: { id: "user-1", name: "Sari Wulandari" } }
  })

const stats = () =>
  ["Lembar tersimpan", "Sudah final", "Masih draft"].map((label) =>
    screen.getByText(label).previousElementSibling?.textContent
  )
const latest = () => screen.getByText("Lembar Terakhir Dibuat").parentElement!.parentElement!
const table = () => document.querySelector("table")!

describe("Dashboard", () => {
  it("greets a new teacher and shows the ready curriculum", async () => {
    const { calls } = await open([])
    expect(document.querySelector("h1")).toHaveTextContent(/^Selamat (pagi|siang|sore|malam), Sari!$/)
    expect(stats()).toEqual(["0", "0", "0"])
    for (
      const text of [
        /Belum ada lembar ujian/,
        /Belum ada riwayat ujian/,
        "Riwayat terbaru",
        "Matematika",
        /2 mapel siap generate untuk Kelas 5–6/,
        "Capaian Pembelajaran · Fase C",
        TIPS.title,
        "Bilangan.",
        TIPS.footer
      ]
    ) expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByText("Buka bank soal").closest("a")).toHaveAttribute("href", "/bank-soal")
    expect(screen.queryByText(/Tidak ada lembar disentuh/)).toBeNull()
    expect(lastQuery(calls, TIPS_ROUTE)).toEqual({ subject: "bahasa_indonesia", grade: "5" })
  })

  it("requests exams and the catalog together", async () => {
    const pending = deferred()
    const { sent } = mockApi({ [LIST]: pending.handler, [CATALOG]: catalog, [TIPS_ROUTE]: TIPS })
    const loading = (Route.options.loader as unknown as () => Promise<unknown>)()
    expect(sent(CATALOG)).toHaveLength(1)
    pending.resolve([])
    await loading
  })

  it("summarises recent sheets and offers printing for a final one", async () => {
    const { calls, router } = await open([final, makeExam({ id: "f2", status: "final" }), draft])
    expect(stats()).toEqual(["3", "2", "1"])
    expect(screen.getByText(/3 dari 3 · urut terbaru/)).toBeInTheDocument()
    expect(screen.getByText("Tidak ada lembar disentuh minggu ini.")).toBeInTheDocument()
    expect(lastQuery(calls, TIPS_ROUTE)).toEqual({ subject: "matematika", grade: "6" })
    expect(latest()).toHaveTextContent("Ujian Final")
    expect(latest()).toHaveTextContent("24 April 2026")
    expect(latest()).toHaveTextContent("Kunci jawaban diunduh atau dicetak terpisah")
    expect(within(table()).getByText("Draft Baru")).toBeInTheDocument()
    expect(within(table()).queryByText("Soal")).toBeNull()
    await click("Aksi lain", table().querySelector("tbody tr")!)
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Ujian online",
      "Duplikat sebagai draft",
      "Hapus lembar"
    ])
    await click("Cetak lembar")
    await expectLocation(router, "/preview?examId=f1")
  })

  it.each([
    ["Koreksi", latest, "/correction/f1"],
    ["Ujian online", latest, "/ujian-online/f1"],
    ["Analitik", latest, "/analytics?examId=f1"],
    ["Koreksi", table, "/correction/f1"]
  ])("%s opens its page (%#)", async (name, scope, href) => {
    const { router } = await open([final])
    await click(name, scope())
    await expectLocation(router, href)
  })

  it("sends a draft back to review", async () => {
    const now = new Date().toISOString()
    const { router } = await open([{ ...draft, updatedAt: now, durationMinutes: 45 }])
    expect(latest()).toHaveTextContent(/Selesaikan review/)
    expect(latest()).toHaveTextContent("Mapel : IPAS")
    expect(latest()).toHaveTextContent("Air · Api +1")
    expect(latest()).toHaveTextContent("45 menit")
    expect(screen.getByText("1 lembar")).toBeInTheDocument()
    expect(screen.queryByText(/Tidak ada lembar disentuh/)).toBeNull()
    expect(screen.queryByText("Koreksi")).toBeNull()
    expect(within(table()).queryByLabelText("Pratinjau")).toBeNull()
    await click("Edit", latest())
    await expectLocation(router, "/review?examId=d1&mode=fast")
  })

  it("duplicates and deletes sheets, refreshing the list", async () => {
    const auto = makeExam({ id: "a1", title: "Bahasa Indonesia / Kelas 5 / formatif", topics: ["Ide Pokok"] })
    const { router, sent } = await open([auto], {
      "DELETE /api/exams/a1": sequence(apiError(500, "Terkunci"), undefined),
      "POST /api/exams/a1/duplicate": makeExam({ id: "copy" })
    })
    await pickAction("Hapus lembar")
    await click("Ya, Hapus")
    await screen.findByText("Terkunci")
    await pickAction("Hapus lembar")
    await click("Ya, Hapus")
    await screen.findByText("Lembar berhasil dihapus")
    await waitFor(() => expect(sent(LIST)).toHaveLength(2))

    fireEvent.click(within(table()).getByText("Duplikat"))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Bahasa Indonesia / Kelas 5 / Ulangan Harian / Ide Pokok")
    await click("Duplikat", dialog)
    await expectLocation(router, "/review?examId=copy&mode=fast")
    expect(sent(LIST)).toHaveLength(3)
  })
})
