import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import {
  apiError,
  button,
  click,
  deferred,
  type FakeApi,
  fill,
  renderRoute,
  sequence
} from "../../__test__/render-route.js"
import { BankQuestionReadonlyBody } from "../../components/bank/bank-question-readonly-body.js"
import { makeExamWithQuestions } from "../../test/fixtures/exam.js"
import { Route as BankRoute } from "../_auth.bank-soal.js"
import { Route as PreviewRoute } from "../_auth.preview.js"
import { Route as PublicRoute } from "../bank-soal-publik.js"
import { bankPage, expectLocation, lastQuery, makeBankSheet, pickAction } from "./pages-fixtures.js"

const MINE = "GET /api/bank/sheets"
const PUBLIC = "GET /api/bank/sheets/public"
const USE = "POST /api/bank/use-sheet"
const UPDATE = "PATCH /api/bank/sheets/exam-1"
const EXAM = "GET /api/exams/exam-1"
const exam = makeExamWithQuestions(["Energi"], { id: "exam-1" })

const openBank = (api: FakeApi = {}) =>
  renderRoute(BankRoute, "/bank-soal", { [MINE]: bankPage(), [PUBLIC]: bankPage([]), ...api })
const openPublic = (api: FakeApi = {}) =>
  renderRoute(PublicRoute, "/bank-soal-publik", { [PUBLIC]: bankPage(), ...api })

describe("Bank Soal", () => {
  it("lists own sheets, changes visibility and opens a copy in Review", async () => {
    const pending = deferred()
    const { router, sent } = await openBank({
      [MINE]: bankPage([makeBankSheet({ title: "IPAS / Kelas 5 / formatif" })]),
      [UPDATE]: makeBankSheet({ isPublic: false }),
      [USE]: pending.handler
    })
    await screen.findByText("IPAS / Kelas 5 / Ulangan Harian")
    expect(screen.getByText("18")).toBeInTheDocument()
    expect(screen.getByText("24 Apr 2026")).toBeInTheDocument()
    expect(screen.getByText(/lembar tersimpan/)).toHaveTextContent("1 lembar tersimpan — 1 IPAS")
    expect(screen.getByText("Visibilitas")).toBeInTheDocument()
    expect(screen.getByLabelText("Pratinjau")).toBeInTheDocument()
    expect(screen.queryByLabelText("Filter penulis")).toBeNull()

    await pickAction("Jadikan privat")
    await screen.findByText("Privat")
    expect(sent(UPDATE)).toEqual([{ isPublic: false }])

    await click("Pakai lembar")
    expect(button("Memuat…")).toBeDisabled()
    pending.resolve({ examId: "copy-1", reviewMode: "slow" })
    await expectLocation(router, "/review?examId=copy-1&mode=slow")
    expect(sent(USE)).toEqual([{ sourceExamId: "exam-1" }])
  })

  it("reports failed actions and loads and recovers on retry", async () => {
    await openBank({
      [MINE]: sequence(() => new Response("<html>"), apiError(500, "Server sibuk"), bankPage()),
      [UPDATE]: apiError(500, "Gagal ubah"),
      [USE]: apiError(500, "Gagal pakai")
    })
    await screen.findByText("Gagal memuat bank soal")
    await click("Coba lagi")
    await screen.findByText("Server sibuk")
    expect(screen.getByText("Gagal memuat bank soal")).toBeInTheDocument()
    await click("Coba lagi")
    await pickAction("Jadikan privat")
    await screen.findByText("Gagal ubah")
    await click("Coba lagi")
    await click("Pakai lembar")
    await screen.findByText("Gagal pakai")
  })

  it("sends filters and paging to the API and resets them", async () => {
    const { calls } = await openBank({ [MINE]: bankPage(undefined, 40) })
    const query = () => lastQuery(calls, MINE)
    await click("Berikutnya")
    await waitFor(() => expect(query()).toMatchObject({ page: "2", limit: "8" }))
    fill("Per halaman", "16")
    await waitFor(() => expect(query()).toMatchObject({ page: "1", limit: "16" }))

    fill("Cari teks soal", " air ")
    fill("Filter mata pelajaran", "ipas")
    fill("Filter topik", "energi")
    fill("Filter tingkat kesulitan", "mudah")
    fill("Urutkan", "kesulitan")
    await waitFor(() =>
      expect(query()).toEqual({
        subject: "ipas",
        difficulty: "mudah",
        topic: "energi",
        search: "air",
        sort: "kesulitan",
        page: "1",
        limit: "16"
      })
    )
    await click("Reset filter")
    await waitFor(() => expect(query()).toEqual({ sort: "terbaru", page: "1", limit: "16" }))
  })

  it("switches to the public tab and previews a sheet there", async () => {
    const { calls, router } = await openBank({
      [MINE]: bankPage([]),
      [PUBLIC]: sequence(bankPage([]), bankPage()),
      [EXAM]: exam
    })
    await screen.findByText("Bank soal masih kosong")
    expect(screen.getByRole("link", { name: "Generate ujian" })).toHaveAttribute("href", "/generate")
    await click("Bank Publik")
    await screen.findByText("Belum ada lembar publik")
    fill("Filter penulis", "Siti")
    await screen.findByText("Bu Siti")
    expect(lastQuery(calls, PUBLIC)).toMatchObject({ author: "Siti" })
    expect(screen.queryByLabelText("Aksi lain")).toBeNull()
    expect(button("Pakai lembar")).toBeEnabled()
    await click("Pratinjau")
    await screen.findByText("Soal 1")
    await click("Buka halaman cetak")
    await expectLocation(router, "/preview?examId=exam-1")
  })

  it.each([
    ["signed-in", openBank, MINE],
    ["public", openPublic, PUBLIC]
  ])("offers grades 1-6 and no popularity sort on the %s bank", async (_, open, route) => {
    const { calls } = await open()
    const grade = await screen.findByLabelText<HTMLSelectElement>("Filter kelas")
    expect([...grade.options].map((o) => o.text)).toEqual([
      "Semua kelas",
      ...[1, 2, 3, 4, 5, 6].map((n) => `Kelas ${n}`)
    ])
    expect(screen.queryByText("Terpopuler")).toBeNull()
    fill("Filter kelas", "2")
    await waitFor(() => expect(lastQuery(calls, route)).toMatchObject({ grade: "2" }))
  })

  it("redirects a draft from Preview to Review", async () => {
    const draft = makeExamWithQuestions("draft-1", { reviewMode: "slow", questionCount: 1 })
    const { router } = await renderRoute(PreviewRoute, "/preview?examId=draft-1", {
      "GET /api/exams/draft-1": draft
    })
    await expectLocation(router, "/review?examId=draft-1&mode=slow")
  })
})

describe("Bank Soal Publik", () => {
  it("lets visitors browse and preview without using or printing sheets", async () => {
    const { calls } = await openPublic({
      [PUBLIC]: sequence(apiError(500, "Server sibuk"), bankPage(undefined, 30)),
      [EXAM]: exam
    })
    for (const name of ["Ujian Sekolah", "Login untuk pakai lembar"]) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", "/")
    }
    await screen.findByText("Gagal memuat bank soal publik")
    await click("Coba lagi")
    await screen.findByText("Halaman 1 / 2")
    expect(button("Sebelumnya")).toBeDisabled()
    expect(screen.queryByText("Pakai lembar")).toBeNull()
    expect(screen.getByLabelText("Pratinjau")).toBeInTheDocument()

    await click("Berikutnya")
    await screen.findByText("Halaman 2 / 2")
    expect(lastQuery(calls, PUBLIC)).toMatchObject({ page: "2", limit: "20" })
    await click("Sebelumnya")
    await screen.findByText("Halaman 1 / 2")

    await click("Lembar Energi")
    const dialog = within(await screen.findByRole("dialog"))
    await dialog.findByText("Soal 1")
    expect(dialog.queryByText("Buka halaman cetak")).toBeNull()
    fireEvent.click(dialog.getAllByRole("button", { name: "Tutup" })[0]!)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("explains an empty public bank", async () => {
    await openPublic({ [PUBLIC]: bankPage([]) })
    await screen.findByText("Belum ada lembar publik")
  })

  it("marks the correct option of a read-only question", () => {
    render(
      <BankQuestionReadonlyBody question={{ text: "Energi?", optionA: "Api", optionB: "Batu", correctAnswer: "a" }} />
    )
    expect(screen.getByText("Kunci A")).toBeInTheDocument()
    expect(screen.getByTestId("bank-readonly-option-a")).toHaveClass("bg-success-bg")
    expect(screen.getByTestId("bank-readonly-option-b")).not.toHaveClass("bg-success-bg")
  })
})
