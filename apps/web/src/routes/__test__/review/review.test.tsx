import { academicYearFor, type ClassEntity } from "@teacher-exam/shared"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { apiError, fill, renderRoute, sequence } from "../../../__test__/render-route.js"
import { examDraftStore } from "../../../lib/exam-draft-store.js"
import { makeClass, makeMcqMulti, makeProfile, makeTrueFalse } from "../../../test/fixtures/exam.js"
import { Route } from "../../_auth.review.js"
import {
  absent,
  btn,
  dialog,
  failed,
  FIGURE,
  FINALIZE,
  finalizeButton,
  findButton,
  findDialog,
  flagged,
  gone,
  MODES,
  openEditor,
  openReview,
  PATCH,
  patchQ,
  pending,
  pick,
  press,
  pressId,
  q,
  REASON,
  saveText,
  seen,
  sheet,
  type
} from "./harness.js"

const mixed = [
  q(1, { sourcePage: 4, figure: FIGURE, text: "Hitung $\\frac{3}{4}$" }),
  makeMcqMulti(2),
  makeTrueFalse(3)
]

async function tooltip(trigger: HTMLElement) {
  fireEvent.focus(trigger)
  const text = (await screen.findByRole("tooltip")).textContent
  fireEvent.blur(trigger)
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())
  return text
}

describe("Review page", () => {
  it("redirects to the dashboard without an exam", async () => {
    const { router } = await renderRoute(Route, "/review")
    expect(router.state.location.pathname).toBe("/dashboard")
    expect(Route.options.pendingComponent).toBeDefined()
  })

  it("greets once after generating and switches modes keeping the exam in the URL", async () => {
    const { router } = await openReview("fast", [pending()], {}, "&from=generate")
    await seen("Lembar berhasil dibuat")
    await waitFor(() => expect(router.state.location.search).toEqual({ mode: "fast", examId: "E" }))
    expect(screen.getAllByText("Lembar berhasil dibuat")).toHaveLength(1)

    press("Switch ke Review Detail")
    await seen("Review (1 soal)")
    expect(router.state.location.search).toEqual({ mode: "slow", examId: "E" })
    press("Switch ke Mode Cepat")
    await seen("Pindah ke Mode Cepat?")
    expect(router.state.location.search).toMatchObject({ mode: "slow" })
    press("Pindah ke Mode Cepat")
    await seen("Konfirmasi Paket")
    expect(router.state.location.search).toEqual({ mode: "fast", examId: "E" })
  })

  it("leaves detail mode without asking while nothing is decided", async () => {
    const { router } = await openReview("slow", [pending()])
    press("Switch ke Mode Cepat")
    await waitFor(() => expect(router.state.location.search).toEqual({ mode: "fast", examId: "E" }))
  })

  it("regenerates the package from the same settings and keeps the draft", async () => {
    const { router, writes } = await openReview("fast", [q()])
    press("Regenerate")
    const confirm = await dialog()
    expect(confirm).toHaveTextContent("tetap tersimpan di Riwayat, termasuk 1 soal")
    expect(confirm).not.toHaveTextContent(/dibuang|hilang/)
    press("Regenerate paket", confirm)
    await waitFor(() => expect(router.state.location).toMatchObject({ pathname: "/generate", search: { from: "E" } }))
    expect(writes()).toEqual([])
  })

  it("shows keys, topics and curriculum verdicts in fast mode", async () => {
    const { container } = await openReview("fast", [
      { ...mixed[0]!, validationStatus: "valid", validationReason: "Sesuai CP." },
      mixed[1]!,
      { ...mixed[2]!, validationStatus: "invalid" }
    ])
    expect(screen.getByTestId("fast-mode-legend")).toHaveTextContent("Hasil cek kurikulum otomatis")
    expect(screen.getByTestId("source-page-1")).toHaveTextContent("Hal. 4")
    expect(container.querySelector(".katex")).not.toBeNull()
    expect(container.querySelector("[data-figure-svg]")).not.toBeNull()
    expect(container.textContent).not.toContain("$")
    const keys = screen.getAllByTestId("fast-mode-answer-key-badge")
    expect(keys.map((key) => key.textContent)).toEqual(["Kunci A", "Kunci A, C", "Kunci B, S, B"])
    expect(await tooltip(keys[1]!)).toBe("Jawaban benar: pilihan A dan C")
    const topic = screen.getAllByTestId("fast-mode-topic-badge")[0]!
    expect(topic).toHaveTextContent(/^Teks$/)
    expect(await tooltip(topic)).toBe("Topik: Teks Narasi")
    expect(screen.getByTestId("curriculum-badge-invalid")).toHaveTextContent(/^Tidak$/)
    expect(await tooltip(screen.getByTestId("curriculum-badge-valid"))).toContain("Sesuai CP.")
  })

  it("shows full cards with highlighted keys in detail mode", async () => {
    const { container } = await openReview("slow", [
      { ...mixed[0]!, validationStatus: "needs_review" },
      mixed[1]!,
      mixed[2]!
    ])
    absent("fast-mode-legend")
    expect(screen.getByTestId("source-page-1")).toHaveTextContent("Hal. 4")
    expect(container.querySelector(".katex")).not.toBeNull()
    expect(container.querySelector("[data-figure-svg]")).not.toBeNull()
    expect(screen.getByTestId("curriculum-badge-needs_review")).toHaveTextContent("Perlu review")
    const lit = ["a", "b", "c", "d"].filter((l) =>
      screen.getByTestId(`slow-option-${l}-q-2`).classList.contains("bg-success-bg")
    )
    expect(lit).toEqual(["a", "c"])
    expect(screen.getByTestId("slow-option-a-q-1")).toHaveClass("bg-success-bg")
    expect(screen.getAllByText("B")).toHaveLength(2)
    expect(screen.getAllByText("S")).toHaveLength(1)
  })
})

describe("Review decisions", () => {
  it("accepts, undoes and rolls back a single decision", async () => {
    const { sent } = await openReview("slow", [pending()], {
      [patchQ()]: sequence(q(), pending(), apiError(500, "Server sibuk"))
    })
    absent("replace-question-1")
    expect(finalizeButton()).toBeDisabled()
    press("Terima")
    expect(screen.getByText("Diterima")).toBeInTheDocument()
    expect(screen.getByText("1 dari 1 siap")).toBeInTheDocument()
    expect(findButton("Tolak")).toBeNull()
    expect(btn("Terima Semua")).toBeDisabled()
    expect(screen.getByTestId("replace-question-1")).toHaveTextContent("Ganti soal")
    expect(finalizeButton()).toBeEnabled()

    press("Batalkan terima")
    expect(btn("Tolak")).toBeEnabled()
    press("Terima")
    await seen("Gagal menerima soal")
    expect(screen.getByText("Server sibuk")).toBeInTheDocument()
    expect(screen.queryByText("Diterima")).toBeNull()
    expect(sent(patchQ())).toEqual([{ status: "accepted" }, { status: "pending" }, { status: "accepted" }])
  })

  it("accepts all and rolls back only the failed question", async () => {
    const { writes } = await openReview("slow", [pending(1), pending(2), q(3)], { [patchQ(2)]: apiError(500) })
    press("Terima Semua")
    await seen("Gagal menerima 1 soal")
    expect(writes().map((call) => [call.route, call.body])).toEqual([
      [patchQ(1), { status: "accepted" }],
      [patchQ(2), { status: "accepted" }]
    ])
    expect(screen.getAllByText("Diterima")).toHaveLength(2)
    expect(finalizeButton()).toBeDisabled()
  })

  it("holds flagged questions in fast mode until accepted", async () => {
    const { writes } = await openReview("fast", [flagged(1), pending(2), flagged(3, { status: "accepted" })])
    expect(screen.getAllByText("2 dari 3 soal diterima · 1 menunggu persetujuan")).toHaveLength(2)
    expect(screen.getByTestId("quality-pending-1")).toHaveTextContent("Menunggu persetujuan")
    absent("accept-question-2")
    absent("accept-question-3")
    expect(screen.getByTestId("validate-curriculum-btn")).toHaveTextContent("Periksa kurikulum")

    press(finalizeButton())
    await seen("Masih ada soal yang perlu ditinjau")
    expect(writes()).toEqual([])
    pressId("accept-question-1")
    absent("quality-pending-1")
    expect(screen.getAllByText("3 soal auto-diterima")).toHaveLength(2)
    await waitFor(() => expect(writes()).toMatchObject([{ route: patchQ(1), body: { status: "accepted" } }]))
  })

  it("accepts all flagged questions without touching placeholders", async () => {
    const { writes } = await openReview("fast", [flagged(1), flagged(2), failed(3)])
    pressId("accept-all-flagged")
    absent("accept-all-flagged")
    await waitFor(() => expect(writes().map((call) => call.route)).toEqual([patchQ(1), patchQ(2)]))
  })

  it.each(MODES)("applies the cleared verdict after an edit in %s mode", async (mode) => {
    await openReview(mode, [flagged()], { [patchQ()]: pending(1, { text: "Soal bersih" }) })
    expect(screen.getByTestId("review-reason-1")).toHaveTextContent(REASON)
    await saveText("Soal bersih", await openEditor(mode))
    await seen("Soal disimpan")
    absent("review-reason-1")
    absent("curriculum-badge-needs_review")
    absent("quality-pending-1")
    if (mode === "fast") expect(finalizeButton()).toBeEnabled()
  })

  it("checks the curriculum and filters flagged questions", async () => {
    const checked = sheet([
      q(1, { validationStatus: "invalid", validationReason: "Di luar bab." }),
      q(2, { validationStatus: "needs_review" }),
      q(3, { validationStatus: "valid", validationReason: "Sesuai CP." })
    ])
    await openReview("fast", [q(1), q(2), q(3)], {
      "POST /api/exams/E/validate-curriculum": sequence(apiError(500), checked)
    })
    pressId("validate-curriculum-btn")
    await seen("Pemeriksaan kurikulum gagal")
    pressId("validate-curriculum-btn")
    await seen("2 soal perlu review kurikulum.")
    expect(screen.getByTestId("validate-curriculum-btn")).toHaveTextContent("Periksa ulang kurikulum")
    expect(screen.getByText("2 perlu review")).toBeInTheDocument()
    expect(screen.getByTestId("review-reason-2")).toHaveTextContent("Soal ini perlu ditinjau ulang.")
    absent("review-reason-3")

    pressId("review-only-filter")
    expect(screen.getByText("Soal nomor 1")).toBeInTheDocument()
    expect(screen.queryByText("Soal nomor 3")).toBeNull()
    expect(btn("Turunkan soal 1")).toBeDisabled()
  })
})

describe("Finalizing", () => {
  it("saves prefilled details and accepts pending questions before finalizing", async () => {
    const exam = sheet([pending(1), q(2)], { schoolName: null, academicYear: null })
    const { router, writes } = await openReview("fast", exam, { "GET /api/me": makeProfile({ school: "SD Melati" }) })
    expect(screen.getByLabelText("Nama Sekolah")).toHaveValue("SD Melati")
    press(finalizeButton())
    await waitFor(() => expect(router.state.location).toMatchObject({ pathname: "/preview", search: { examId: "E" } }))
    expect(writes().map((call) => [call.route, call.body])).toEqual([
      [PATCH, { schoolName: "SD Melati", academicYear: academicYearFor(new Date()) }],
      [patchQ(1), { status: "accepted" }],
      [FINALIZE, null]
    ])
  })

  it.each(MODES)("finalizes a complete sheet in %s mode without extra writes", async (mode) => {
    const { router, sent, writes } = await openReview(mode, [q()])
    expect(screen.getByLabelText("Nama Sekolah")).toHaveValue("SD Negeri 1")
    expect(sent("GET /api/me")).toEqual([])
    press(finalizeButton())
    await waitFor(() => expect(router.state.location.pathname).toBe("/preview"))
    expect(writes().map((call) => call.route)).toEqual([FINALIZE])
  })

  it("does not auto-accept in detail mode", async () => {
    const { router, writes } = await openReview("slow", [pending()])
    press("Terima")
    press(finalizeButton())
    await waitFor(() => expect(router.state.location.pathname).toBe("/preview"))
    expect(writes().map((call) => call.route)).toEqual([patchQ(), FINALIZE])
  })

  it.each([
    [{ pendingCount: 1 }, "Semua soal harus diterima sebelum finalisasi."],
    [{ failedQuestionNumbers: [20] }, "Soal nomor 20 belum berhasil dibuat."]
  ])("explains a refused finalize with %j", async (details, message) => {
    const refused = Response.json(
      { message: "Soal nomor 20 belum berhasil dibuat.", code: "FINALIZE_NOT_ALLOWED", details },
      { status: 422 }
    )
    const { router } = await openReview("fast", [q()], { [FINALIZE]: refused })
    press(finalizeButton())
    const toast = (await seen("Gagal finalisasi")).parentElement!
    expect(within(toast).getByText(message)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/review")
    await gone("Menyimpan...")
  })
})

const LIST = "GET /api/classes"
const CREATE = "POST /api/classes"
const UPDATE = "PATCH /api/classes/cls-1"
const SAVE = "Simpan sebagai template"

function commit(label: string, value: string) {
  fill(label, value)
  fireEvent.blur(screen.getByLabelText(label))
}

describe("Sheet details", () => {
  it("saves each field on its own", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 9, 5, 9))
    const { sent } = await openReview("fast", sheet([q()], { schoolName: null, examDate: null, academicYear: null }))
    expect(screen.getByLabelText("Tahun Pelajaran")).toHaveTextContent("2026/2027")
    expect(finalizeButton()).toBeDisabled()
    expect(screen.getByText("Lengkapi nama sekolah dan tanggal ujian.")).toBeInTheDocument()

    commit("Nama Sekolah", "SD 1")
    expect(screen.getByText("Lengkapi tanggal ujian.")).toBeInTheDocument()
    press(screen.getByLabelText("Tanggal Ujian"))
    await screen.findByRole("grid")
    press(document.querySelector("[data-day=\"2026-10-12\"] button")!)
    expect(screen.getByLabelText("Tanggal Ujian")).toHaveTextContent("12 Oktober 2026")
    expect(finalizeButton()).toBeEnabled()

    commit("Durasi (menit)", "90")
    commit("Petunjuk Pengerjaan", "Teliti.")
    await waitFor(() =>
      expect(sent(PATCH)).toEqual([
        { schoolName: "SD 1" },
        { examDate: "2026-10-12" },
        { durationMinutes: 90 },
        { instructions: "Teliti." }
      ])
    )
  })

  it("saves each chosen option", async () => {
    const { sent } = await openReview("fast", [q()])
    await pick("Tahun Pelajaran", "2024/2025")
    await pick("Semester", "Genap")
    await pick("Jenis Ujian", "UTS · Sumatif Tengah Semester")
    await waitFor(() =>
      expect(sent(PATCH)).toEqual([{ academicYear: "2024/2025" }, { semester: "genap" }, { examType: "sts" }])
    )
  })

  it.each(["2026-10-12", "12 Oktober 2026"])("shows the saved date %s", async (examDate) => {
    await openReview("fast", sheet([q()], { examDate }))
    expect(screen.getByLabelText("Tanggal Ujian")).toHaveTextContent("12 Oktober 2026")
  })

  it("reports a failed save and ignores a non-numeric duration", async () => {
    const { sent } = await openReview("fast", [q()], { [PATCH]: apiError(500) })
    const duration = screen.getByLabelText("Durasi (menit)")
    type(duration, "abc")
    expect(duration).toHaveValue("60")
    Object.defineProperty(duration, "value", { configurable: true, writable: true, value: "abc" })
    fireEvent.blur(duration)
    commit("Nama Sekolah", "SD 2")
    await seen("Gagal menyimpan metadata")
    expect(sent(PATCH)).toEqual([{ schoolName: "SD 2" }])
  })

  it("follows the date in an automatic title until the sheet is renamed", async () => {
    const title = "Bahasa Indonesia / Kelas 6 / Ulangan Harian / Teks Narasi"
    await openReview("slow", sheet([q()], { title, examDate: null }))
    act(() => examDraftStore.setMetadata({ examDate: "2026-10-12" }))
    expect(screen.getByText(`${title} / 12 Okt 2026`)).toBeInTheDocument()
    press("Ganti nama")
    fill("Nama lembar", "Remedial")
    press("Simpan nama")
    await seen("Remedial")
    act(() => examDraftStore.setMetadata({ examDate: "2026-10-13" }))
    expect(screen.getByText("Remedial")).toBeInTheDocument()
  })
})

describe("Class templates", () => {
  const template = makeClass({ defaultExamType: "tka", defaultDurationMinutes: 120 })
  const applied = {
    schoolName: "SDN Jakarta",
    academicYear: "2025/2026",
    semester: "ganjil",
    examType: "tka",
    examDate: "2026-05-14",
    durationMinutes: 120,
    instructions: "Kerjakan dengan teliti."
  }

  it("applies a complete template and saves changes back to it", async () => {
    const incomplete = makeClass({ id: "cls-2" as ClassEntity["id"], name: "Belum lengkap", schoolName: null })
    const { sent } = await openReview("fast", [q()], {
      [LIST]: [template, incomplete],
      [UPDATE]: sequence(apiError(500), template)
    })
    fill("Petunjuk Pengerjaan", "Manual")
    press(screen.getByLabelText("Template Kelas"))
    const option = await screen.findByText("Kelas 5A · SDN Jakarta")
    expect(screen.queryByText(/Belum lengkap/)).toBeNull()
    press(option)
    await seen("Template kelas diterapkan")
    expect(sent(PATCH)).toEqual([applied])
    expect(screen.getByLabelText("Nama Sekolah")).toHaveValue("SDN Jakarta")
    expect(screen.getByLabelText("Semester")).toHaveTextContent("Ganjil")
    expect(screen.getByLabelText("Jenis Ujian")).toHaveTextContent("TKA")
    expect(screen.getByLabelText("Durasi (menit)")).toHaveValue("120")
    expect(screen.getByLabelText("Petunjuk Pengerjaan")).toHaveValue(applied.instructions)

    press(SAVE)
    await seen("Gagal memperbarui template")
    press(SAVE)
    await seen("Template kelas diperbarui")
    expect(sent(UPDATE)[1]).toEqual({
      name: "Kelas 5A",
      schoolName: "SDN Jakarta",
      academicYear: "2025/2026",
      semester: "ganjil",
      defaultExamType: "tka",
      defaultExamDate: "2026-05-14",
      defaultDurationMinutes: 120,
      defaultInstructions: "Kerjakan dengan teliti."
    })
  })

  it("leaves fields a sparse template does not set", async () => {
    const sparse = makeClass({
      semester: null,
      defaultExamDate: null,
      defaultDurationMinutes: null,
      defaultInstructions: null
    })
    const { sent } = await openReview("fast", [q()], { [LIST]: [sparse], [PATCH]: apiError(500) })
    press(screen.getByLabelText("Template Kelas"))
    press(await screen.findByText("Kelas 5A · SDN Jakarta"))
    await seen("Gagal menerapkan template")
    expect(sent(PATCH)).toEqual([{ schoolName: "SDN Jakarta", academicYear: "2025/2026", examType: "formatif" }])
    expect(screen.getByLabelText("Durasi (menit)")).toHaveValue("60")
  })

  it("saves the details as a new template", async () => {
    const created = makeClass({ name: "Kelas 6B" })
    const { sent } = await openReview("fast", sheet([q()], { schoolName: null }), {
      [LIST]: apiError(500),
      [CREATE]: sequence(apiError(500), created)
    })
    press(SAVE)
    await seen("Lengkapi template kelas")
    expect(findDialog()).toBeNull()

    fill("Nama Sekolah", " SD 1 ")
    fill("Durasi (menit)", "")
    press(SAVE)
    const form = await dialog()
    expect(screen.getByLabelText("Nama template")).toHaveValue(" SD 1 ")
    fill("Nama template", " ")
    expect(btn("Simpan", form)).toBeDisabled()
    fill("Nama template", " Kelas 6B ")
    press("Simpan", form)
    await seen("Gagal menyimpan template")
    press("Simpan", form)
    await seen("Template kelas disimpan")
    expect(findDialog()).toBeNull()
    expect(screen.getByLabelText("Template Kelas")).toHaveTextContent("Kelas 6B")
    expect(sent(CREATE)[1]).toEqual({
      name: "Kelas 6B",
      schoolName: "SD 1",
      academicYear: "2025/2026",
      defaultExamType: "formatif",
      defaultExamDate: "2025-06-01"
    })
  })
})
