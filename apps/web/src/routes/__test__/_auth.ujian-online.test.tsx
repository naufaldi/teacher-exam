import type { ExamWithQuestions } from "@teacher-exam/shared"
import { act, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  apiError,
  button,
  choose,
  click,
  type FakeApi,
  fill,
  renderRoute,
  sequence
} from "../../__test__/render-route.js"
import type * as FeatureFlags from "../../lib/feature-flags.js"
import { makeClass, makeExam, makeExamWithQuestions, makeMonitorStudent } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.ujian-online.$examId.js"

const flags = vi.hoisted(() => ({ enabled: true }))
vi.mock("../../lib/feature-flags.js", async (importOriginal) => ({
  ...(await importOriginal<typeof FeatureFlags>()),
  get DELIVERY_ENABLED() {
    return flags.enabled
  }
}))
beforeEach(() => {
  flags.enabled = true
})

const EXAM = "GET /api/exams/exam-1"
const LIST = "GET /api/exams/exam-1/sessions"
const CREATE = "POST /api/exams/exam-1/sessions"
const CLASSES = "GET /api/classes"
const MONITOR = "GET /api/sessions/ses-1/monitor"
const CLOSE = "POST /api/sessions/ses-1/close"
const GRADE = "POST /api/sessions/ses-1/grade"
const SHEET = "GET /api/bank/sheets/exam-1"
const HIDE = "PATCH /api/bank/sheets/exam-1"

const exam = (overrides: Partial<ExamWithQuestions> = {}) =>
  makeExamWithQuestions("exam-1", {
    questionCount: 5,
    overrides: { grade: 5, status: "final", durationMinutes: 45, ...overrides }
  })
const session = (overrides: Record<string, unknown> = {}) => ({
  id: "ses-1",
  examId: "exam-1",
  classId: "cls-1",
  sessionCode: "ABC123",
  opensAt: "2026-12-30T01:00:00.000Z",
  closesAt: "2026-12-30T03:00:00.000Z",
  durationMinutes: 45,
  status: "scheduled",
  effectiveStatus: "scheduled",
  className: "Kelas 5A",
  joinedCount: 0,
  submittedCount: 0,
  gradedCount: 0,
  createdAt: "2026-12-27T00:00:00.000Z",
  updatedAt: "2026-12-27T00:00:00.000Z",
  ...overrides
})
const live = session({ effectiveStatus: "open" })
const closed = session({ effectiveStatus: "closed", status: "closed" })
const monitor = (s: object, ...students: Array<unknown>) => ({ session: s, totalQuestions: 5, students })
const student = (
  studentName: string,
  state: "in_progress" | "submitted" | "expired",
  answeredCount = 0,
  score: number | null = null
) => makeMonitorStudent({ id: studentName as never, studentName, state, answeredCount, score })
const twoClasses = [makeClass(), makeClass({ id: "cls-2" as never, name: "Kelas 6B" })]
const sheet = (isPublic: boolean) => ({
  ...makeExam({ status: "final" }),
  isPublic,
  questionCount: 5,
  bankedAt: live.createdAt
})
const banked = exam({ bankedAt: live.createdAt })

const open = (api: FakeApi = {}) =>
  renderRoute(Route, "/ujian-online/exam-1", {
    [EXAM]: exam(),
    [CLASSES]: [makeClass()],
    [LIST]: [],
    [MONITOR]: monitor(session()),
    ...api
  }, { path: "/ujian-online/$examId" })
const watch = (s: object, ...students: Array<unknown>) => ({ [LIST]: [s], [MONITOR]: monitor(s, ...students) })

const card = (code: string) => screen.getByText(code).closest("li")!
const metrics = (code: string) => Array.from(card(code).querySelectorAll("dd"), (dd) => dd.textContent)
const cells = (name: string) =>
  Array.from(screen.getByText(name).closest("tr")!.querySelectorAll("td"), (td) => td.textContent)
const link = (name: string | RegExp) => screen.getByRole("link", { name })
const seen = (text: string | RegExp) => screen.findByText(text)
const monitoring = (code: string) => screen.findByRole("heading", { name: `Pantau sesi ${code}` })
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

describe("teacher online exam — scheduling", () => {
  it("shows Segera hadir and reads no delivery data when the feature is off", async () => {
    flags.enabled = false
    const { calls } = await open()
    await seen("Segera hadir")
    expect(calls.map((call) => call.route)).toEqual([EXAM])
  })

  it("does not render the page for a foreign or missing exam", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { calls } = await open({ [EXAM]: apiError(404, "Exam not found", "NOT_FOUND") })
    await seen(/something went wrong/i)
    expect(screen.queryByRole("heading", { name: "Ujian online" })).toBeNull()
    expect(new Set(calls.map((call) => call.route))).toEqual(new Set([EXAM]))
  })

  it("asks to finalize a draft exam", async () => {
    await open({ [EXAM]: exam({ status: "draft" }) })
    await seen("Finalisasi lembar dulu")
    expect(screen.getByText("Bahasa Indonesia · Kelas 5 · 5 soal")).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: /Jadwalkan sesi|^Sesi$/ })).toBeNull()
  })

  it("asks to create a class when none exists", async () => {
    await open({ [CLASSES]: [] })
    await seen("Buat kelas dulu")
    expect(link("Buka Kelas")).toHaveAttribute("href", "/kelas")
    expect(screen.queryByRole("button", { name: "Jadwalkan" })).toBeNull()
  })

  it("schedules the chosen class with ISO times and opens its monitor", async () => {
    const created = session({ id: "ses-2", classId: "cls-2", className: "Kelas 6B", sessionCode: "NEW123" })
    const { sent } = await open({
      [CLASSES]: twoClasses,
      [LIST]: sequence([], [created]),
      [CREATE]: created,
      "GET /api/sessions/ses-2/monitor": monitor(created)
    })
    await seen(/Belum ada sesi\. Jadwalkan sesi di atas/)
    await click("Jadwalkan")
    expect(screen.getByRole("alert")).toHaveTextContent("Pilih kelas yang akan mengikuti ujian.")
    expect(sent(CREATE)).toEqual([])

    await choose("Kelas", "Kelas 6B")
    fill("Dibuka", "2026-12-30T09:00")
    fill("Ditutup", "2026-12-30T11:30")
    fill(/Durasi/, "90")
    await click("Jadwalkan")
    await seen("Sesi dijadwalkan")
    expect(screen.getByText("Kode NEW123")).toBeInTheDocument()
    expect(sent(CREATE)).toEqual([{
      classId: "cls-2",
      opensAt: new Date("2026-12-30T09:00").toISOString(),
      closesAt: new Date("2026-12-30T11:30").toISOString(),
      durationMinutes: 90
    }])
    await monitoring("NEW123")
    expect(button("Sedang dipantau", card("NEW123"))).toHaveAttribute("aria-pressed", "true")
  })

  it.each([
    ["Ditutup", "2026-12-30T09:00", "Waktu tutup harus setelah waktu buka."],
    ["Ditutup", "", "Isi waktu buka dan tutup."],
    ["Durasi per siswa (menit)", "0", "Durasi minimal 1 menit."],
    ["Durasi per siswa (menit)", "1.5", "Durasi minimal 1 menit."]
  ])("rejects %s = %j without calling the API", async (label, value, message) => {
    const { sent } = await open()
    await seen("Jadwalkan sesi")
    fill("Dibuka", "2026-12-30T10:00")
    fill("Ditutup", "2026-12-30T12:00")
    fill(label, value)
    await click("Jadwalkan")
    expect(screen.getByRole("alert")).toHaveTextContent(message)
    expect(sent(CREATE)).toEqual([])
  })

  it("shows short API validation messages and hides other failures", async () => {
    await open({ [CREATE]: sequence(apiError(400, "Tanggal sesi tidak valid"), apiError(404, "Class not found")) })
    await click("Jadwalkan")
    await seen("Tanggal sesi tidak valid")
    await click("Jadwalkan")
    await seen("Gagal menjadwalkan sesi. Coba lagi.")
    expect(button("Jadwalkan")).toBeEnabled()
  })
})

describe("teacher online exam — sessions", () => {
  it("lists sessions with status and counts and switches the monitor", async () => {
    const second = session({
      id: "ses-2",
      sessionCode: "DEF456",
      className: "Kelas 5B",
      effectiveStatus: "open",
      joinedCount: 3,
      submittedCount: 2,
      gradedCount: 1
    })
    const third = {
      ...closed,
      id: "ses-3",
      sessionCode: "GHI789",
      className: null,
      joinedCount: 4,
      submittedCount: 4,
      gradedCount: 4
    }
    await open({
      [LIST]: [session(), second, third],
      [MONITOR]: monitor(session(), student("Budi", "in_progress")),
      "GET /api/sessions/ses-2/monitor": monitor(second, student("Siti", "in_progress"))
    })
    await seen("Budi")
    expect(card("ABC123")).toHaveTextContent(/Kelas 5A.*Terjadwal/)
    expect(metrics("ABC123")).toEqual(["0", "0", "0"])
    expect(card("DEF456")).toHaveTextContent(/Kelas 5B.*Berlangsung/)
    expect(metrics("DEF456")).toEqual(["3", "2", "1"])
    expect(within(card("GHI789")).getByText(/^Kelas ·/)).toBeInTheDocument()
    expect(card("GHI789")).toHaveTextContent("Selesai")
    expect(metrics("GHI789")).toEqual(["4", "4", "4"])

    await click("Pantau", card("DEF456"))
    await monitoring("DEF456")
    await seen("Siti")
    expect(screen.queryByText("Budi")).toBeNull()
    expect(button("Sedang dipantau", card("DEF456"))).toHaveAttribute("aria-pressed", "true")
    expect(button("Pantau", card("ABC123"))).toHaveAttribute("aria-pressed", "false")
  })

  it("retries failed session and monitor loads", async () => {
    const { sent } = await open({
      [LIST]: sequence(apiError(500), [live]),
      [MONITOR]: sequence(apiError(500), monitor(live, student("Ani", "in_progress")))
    })
    await seen("Gagal memuat sesi.")
    expect(sent(MONITOR)).toEqual([])
    await click("Coba lagi")
    await seen("Gagal memuat data sesi.")
    await click("Muat ulang")
    await seen("Ani")
  })

  it("copies the student link or shows it when the clipboard is denied", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("denied"))
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    await open(watch(session()))
    await click("Salin tautan")
    await seen("Tautan disalin")
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/ujian/ABC123`)
    await click("Salin tautan")
    await seen("Salin manual")
    expect(screen.getByText(`${window.location.origin}/ujian/ABC123`)).toBeInTheDocument()
  })
})

describe("teacher online exam — monitoring", () => {
  it("shows each student's progress and keeps unanswered expired work distinct from zero", async () => {
    await open(watch(
      live,
      student("Ani", "in_progress", 2),
      student("Budi", "submitted", 5, 80),
      student("Citra", "expired"),
      student("Dodi", "expired", 3, 0)
    ))
    await seen("Ani")
    expect(cells("Ani")).toEqual(["Ani01", "Mengerjakan", "2/5", expect.any(String), "–"])
    expect(cells("Budi")).toEqual(["Budi01", "Terkumpul", "5/5", expect.any(String), "80"])
    expect(cells("Citra")).toEqual(["Citra01", "Waktu habis", "0/5", expect.any(String), "Tanpa jawaban"])
    expect(cells("Dodi")).toEqual(["Dodi01", "Waktu habis", "3/5", expect.any(String), "0"])
    expect(button("Nilai jawaban")).toBeDisabled()
    expect(screen.queryByRole("link", { name: /Buka Koreksi|Lihat Analitik/ })).toBeNull()
  })

  it.each([
    [session(), /Sesi dibuka .*\. Bagikan tautan ke siswa\./],
    [live, "Bagikan tautan sesi ke siswa. Nama mereka muncul di sini begitu mulai mengerjakan."]
  ])("explains an empty session (%#)", async (s, hint) => {
    await open(watch(s))
    await seen("Belum ada siswa")
    expect(screen.getByText(hint)).toBeInTheDocument()
    expect(screen.getByText("Diperbarui otomatis setiap 15 detik.")).toBeInTheDocument()
  })

  it("refreshes every 15 seconds until the session closes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const { sent } = await open({
      [LIST]: [live],
      [MONITOR]: sequence(
        monitor(live, student("Ani", "in_progress")),
        monitor(live, student("Ani", "in_progress", 2)),
        monitor(closed, student("Ani", "expired", 2))
      )
    })
    await seen("0/5")
    await advance(14_999)
    expect(sent(MONITOR)).toHaveLength(1)
    await advance(1)
    await seen("2/5")
    await advance(15_000)
    await seen("Waktu habis")
    expect(screen.getByText("Sesi selesai. Nilai jawaban yang terkumpul atau tersimpan.")).toBeInTheDocument()
    await advance(30_000)
    expect(sent(MONITOR)).toHaveLength(3)
  })

  it("grades submitted work and reveals the Koreksi and Analitik links", async () => {
    const graded = { ...live, gradedCount: 1 }
    await open({
      [LIST]: sequence([live], [graded]),
      [MONITOR]: sequence(
        monitor(live, student("Budi", "submitted", 5)),
        monitor(graded, student("Budi", "submitted", 5, 80))
      ),
      [GRADE]: sequence(apiError(500), { gradedCount: 1 })
    })
    await seen("Budi")
    await click("Nilai jawaban")
    await seen("Gagal menilai jawaban")
    expect(screen.queryByText("Penilaian selesai")).toBeNull()
    expect(screen.queryByRole("link", { name: /Buka Koreksi/ })).toBeNull()
    await click("Nilai jawaban")
    await seen("Penilaian selesai")
    expect(screen.getByText("1 jawaban dinilai")).toBeInTheDocument()
    await seen("80")
    await waitFor(() => expect(metrics("ABC123")[2]).toBe("1"))
    expect(link(/Buka Koreksi/)).toHaveAttribute("href", "/correction/exam-1")
    expect(link(/Lihat Analitik/)).toHaveAttribute("href", "/analytics?examId=exam-1")
    expect(button("Nilai jawaban")).toBeDisabled()
  })

  it("closes only after confirmation and keeps saved expired work gradable", async () => {
    const { sent } = await open({
      [LIST]: sequence([live], [closed]),
      [MONITOR]: sequence(monitor(live), monitor(closed, student("Dodi", "expired", 3))),
      [CLOSE]: sequence(apiError(500), closed)
    })
    await seen("Belum ada siswa")
    await click("Tutup sesi")
    expect(screen.getByText(/Siswa tidak bisa lagi menyimpan atau mengumpulkan jawaban/)).toBeInTheDocument()
    await click("Batal")
    expect(screen.queryByRole("button", { name: "Ya, tutup sekarang" })).toBeNull()
    expect(sent(CLOSE)).toEqual([])

    await click("Tutup sesi")
    await click("Ya, tutup sekarang")
    await seen("Gagal menutup sesi")
    expect(screen.queryByRole("button", { name: "Ya, tutup sekarang" })).toBeNull()
    expect(card("ABC123")).toHaveTextContent("Berlangsung")

    await click("Tutup sesi")
    await click("Ya, tutup sekarang")
    await seen("Sesi selesai. Nilai jawaban yang terkumpul atau tersimpan.")
    expect(screen.queryByRole("button", { name: "Tutup sesi" })).toBeNull()
    await waitFor(() => expect(card("ABC123")).toHaveTextContent("Selesai"))
    expect(cells("Dodi")).toEqual(expect.arrayContaining(["Waktu habis", "3/5"]))
    await waitFor(() => expect(button("Nilai jawaban")).toBeEnabled())
  })
})

describe("teacher online exam — public bank warning", () => {
  it("warns about public exposure until the sheet is hidden", async () => {
    const { sent } = await open({ [EXAM]: banked, [SHEET]: sheet(true), [HIDE]: sequence(apiError(500), sheet(false)) })
    await seen(/Lembar ini tampil di Bank Soal publik/)
    await click("Sembunyikan dari Bank Soal")
    await seen("Gagal menyembunyikan lembar")
    expect(screen.getByText(/Lembar ini tampil di Bank Soal publik/)).toBeInTheDocument()
    await click("Sembunyikan dari Bank Soal")
    await seen("Lembar ini sudah disembunyikan dari Bank Soal publik.")
    expect(sent(HIDE)).toEqual([{ isPublic: false }, { isPublic: false }])
    expect(screen.queryByRole("button", { name: "Sembunyikan dari Bank Soal" })).toBeNull()
  })

  it("does not warn for a private sheet", async () => {
    const { sent } = await open({ [EXAM]: banked, [SHEET]: sheet(false) })
    await seen("Jadwalkan sesi")
    await waitFor(() => expect(sent(SHEET)).toHaveLength(1))
    await act(async () => {})
    expect(screen.queryByText(/Lembar ini tampil di Bank Soal publik/)).toBeNull()
  })
})
