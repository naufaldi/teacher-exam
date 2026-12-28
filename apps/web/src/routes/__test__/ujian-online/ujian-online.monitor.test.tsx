import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Either } from "effect"
import { describe, expect, it, vi } from "vitest"

import { ApiClientError } from "../../../lib/api-errors.js"
import {
  bankGetSheet,
  bankUpdateSheet,
  gradeSession,
  makeBankSheet,
  makeFinalExam,
  makeMonitorResponse,
  makeSession,
  makeStudent,
  renderOnlineExam,
  sessionsClose,
  sessionsList,
  sessionsMonitor
} from "./setup.js"

function renderSession(
  session = makeSession(),
  monitor = makeMonitorResponse(session),
  exam = makeFinalExam()
): ReturnType<typeof renderOnlineExam> {
  sessionsList.mockResolvedValue(Either.right([session]))
  sessionsMonitor.mockResolvedValue(Either.right(monitor))
  return renderOnlineExam(exam)
}

function rowFor(name: string): HTMLElement {
  const row = screen.getByText(name).closest("tr")
  if (!row) throw new Error(`no student row for ${name}`)
  return row
}

function cardFor(code: string): HTMLElement {
  const item = screen.getByText(code).closest("li")
  if (!item) throw new Error(`no session card for ${code}`)
  return item
}

function metric(card: HTMLElement, label: string): string | null {
  const dt = within(card).getByText(label)
  return dt.parentElement?.querySelector("dd")?.textContent ?? null
}

describe("teacher online exam — monitoring students", () => {
  it("shows each student's state, progress, and score, keeping unanswered expired distinct from zero", async () => {
    const session = makeSession({ effectiveStatus: "open", joinedCount: 4, submittedCount: 1 })
    const monitor = makeMonitorResponse(
      session,
      [
        makeStudent({
          id: "ss-1" as never,
          studentName: "Ani",
          identifier: "01",
          state: "in_progress",
          answeredCount: 2,
          score: null
        }),
        makeStudent({
          id: "ss-2" as never,
          studentName: "Budi",
          identifier: null,
          state: "submitted",
          answeredCount: 5,
          score: 80,
          submittedAt: "2026-12-30T01:30:00.000Z"
        }),
        makeStudent({
          id: "ss-3" as never,
          studentName: "Citra",
          identifier: "03",
          state: "expired",
          answeredCount: 0,
          score: null
        }),
        makeStudent({
          id: "ss-4" as never,
          studentName: "Dodi",
          identifier: "04",
          state: "expired",
          answeredCount: 3,
          score: 0
        })
      ],
      5
    )
    sessionsList.mockResolvedValue(Either.right([session]))
    sessionsMonitor.mockResolvedValue(Either.right(monitor))

    renderOnlineExam()
    expect(await screen.findByRole("heading", { name: "Pantau sesi ABC123" })).toBeInTheDocument()
    await screen.findByText("Ani")

    const ani = rowFor("Ani")
    expect(within(ani).getByText("01")).toBeInTheDocument()
    expect(within(ani).getByText("Mengerjakan")).toBeInTheDocument()
    expect(within(ani).getByText("2/5")).toBeInTheDocument()
    expect(within(ani).getByText("–")).toBeInTheDocument()

    const budi = rowFor("Budi")
    expect(within(budi).getByText("Terkumpul")).toBeInTheDocument()
    expect(within(budi).getByText("5/5")).toBeInTheDocument()
    expect(within(budi).getByText("80")).toBeInTheDocument()

    const citra = rowFor("Citra")
    expect(within(citra).getByText("Waktu habis")).toBeInTheDocument()
    expect(within(citra).getByText("0/5")).toBeInTheDocument()
    expect(within(citra).getByText("Tanpa jawaban")).toBeInTheDocument()
    expect(within(citra).queryByText("0")).not.toBeInTheDocument()

    const dodi = rowFor("Dodi")
    expect(within(dodi).getByText("Waktu habis")).toBeInTheDocument()
    expect(within(dodi).getByText("3/5")).toBeInTheDocument()
    expect(within(dodi).getByText("0")).toBeInTheDocument()
  })

  it("explains an empty scheduled session with its window", async () => {
    const session = makeSession({ effectiveStatus: "scheduled" })
    renderSession(session, makeMonitorResponse(session, []))

    expect(await screen.findByText("Belum ada siswa")).toBeInTheDocument()
    expect(screen.getByText(/Sesi dibuka .*\. Bagikan tautan ke siswa\./)).toBeInTheDocument()
  })

  it("asks the teacher to share the link while an open session has no students", async () => {
    const session = makeSession({ effectiveStatus: "open" })
    renderSession(session, makeMonitorResponse(session, []))

    expect(await screen.findByText("Belum ada siswa")).toBeInTheDocument()
    expect(screen.getByText("Diperbarui otomatis setiap 15 detik.")).toBeInTheDocument()
    expect(
      screen.getByText("Bagikan tautan sesi ke siswa. Nama mereka muncul di sini begitu mulai mengerjakan.")
    ).toBeInTheDocument()
  })

  it("offers Muat ulang after the monitor fails to load", async () => {
    const session = makeSession({ effectiveStatus: "open" })
    sessionsList.mockResolvedValue(Either.right([session]))
    sessionsMonitor.mockResolvedValueOnce(
      Either.left(new ApiClientError({ message: "boom", code: "DATABASE_ERROR", status: 500 }))
    )
    sessionsMonitor.mockResolvedValue(
      Either.right(makeMonitorResponse(session, [makeStudent({ studentName: "Ani" })]))
    )

    renderOnlineExam()
    expect(await screen.findByText("Gagal memuat data sesi.")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Muat ulang" }))

    expect(await screen.findByText("Ani")).toBeInTheDocument()
  })

  it("refreshes an active monitor every 15 seconds and stops once the session is closed", async () => {
    vi.useFakeTimers()
    try {
      const openSession = makeSession({ effectiveStatus: "open" })
      const closedSession = makeSession({ effectiveStatus: "closed", status: "closed" })
      const zeroProgress = makeMonitorResponse(
        openSession,
        [makeStudent({ state: "in_progress", answeredCount: 0, score: null })],
        5
      )
      const twoProgress = makeMonitorResponse(
        openSession,
        [makeStudent({ state: "in_progress", answeredCount: 2, score: null })],
        5
      )
      const closedProgress = makeMonitorResponse(
        closedSession,
        [makeStudent({ state: "expired", answeredCount: 2, score: null })],
        5
      )
      sessionsList.mockResolvedValue(Either.right([openSession]))
      sessionsMonitor.mockResolvedValueOnce(Either.right(zeroProgress))
      sessionsMonitor.mockResolvedValueOnce(Either.right(twoProgress))
      sessionsMonitor.mockResolvedValue(Either.right(closedProgress))

      renderOnlineExam()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText("0/5")).toBeInTheDocument()
      expect(screen.getByText("Mengerjakan")).toBeInTheDocument()
      expect(sessionsMonitor).toHaveBeenCalledTimes(1)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(14_999)
      })
      expect(screen.getByText("0/5")).toBeInTheDocument()
      expect(screen.queryByText("2/5")).not.toBeInTheDocument()
      expect(sessionsMonitor).toHaveBeenCalledTimes(1)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(screen.getByText("2/5")).toBeInTheDocument()
      expect(screen.queryByText("0/5")).not.toBeInTheDocument()
      expect(sessionsMonitor).toHaveBeenCalledTimes(2)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000)
      })
      expect(screen.getByText("Sesi selesai. Nilai jawaban yang terkumpul atau tersimpan.")).toBeInTheDocument()
      expect(screen.getByText("Waktu habis")).toBeInTheDocument()
      expect(sessionsMonitor).toHaveBeenCalledTimes(3)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })
      expect(sessionsMonitor).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("teacher online exam — grading and closing", () => {
  it("disables Nilai jawaban while no submission can be graded", async () => {
    const session = makeSession({ effectiveStatus: "open", joinedCount: 2 })
    const monitor = makeMonitorResponse(session, [
      makeStudent({ id: "ss-1" as never, studentName: "Ani", state: "in_progress", answeredCount: 2, score: null }),
      makeStudent({ id: "ss-2" as never, studentName: "Citra", state: "expired", answeredCount: 0, score: null })
    ])
    sessionsList.mockResolvedValue(Either.right([session]))
    sessionsMonitor.mockResolvedValue(Either.right(monitor))

    renderOnlineExam()
    await screen.findByText("Ani")

    expect(screen.getByRole("button", { name: "Nilai jawaban" })).toBeDisabled()
    expect(screen.queryByRole("link", { name: /Buka Koreksi/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Lihat Analitik/i })).not.toBeInTheDocument()
  })

  it("grades submitted work, reports the count, and reveals Koreksi and Analitik links", async () => {
    const user = userEvent.setup()
    const before = makeSession({ effectiveStatus: "open", joinedCount: 1, submittedCount: 1, gradedCount: 0 })
    const after = makeSession({ effectiveStatus: "open", joinedCount: 1, submittedCount: 1, gradedCount: 1 })
    const ungraded = makeMonitorResponse(before, [
      makeStudent({
        id: "ss-1" as never,
        studentName: "Budi",
        state: "submitted",
        answeredCount: 5,
        score: null,
        submittedAt: "2026-12-30T01:30:00.000Z"
      })
    ])
    const graded = makeMonitorResponse(after, [
      makeStudent({
        id: "ss-1" as never,
        studentName: "Budi",
        state: "submitted",
        answeredCount: 5,
        score: 80,
        submittedAt: "2026-12-30T01:30:00.000Z"
      })
    ])
    sessionsList.mockResolvedValueOnce(Either.right([before]))
    sessionsList.mockResolvedValue(Either.right([after]))
    sessionsMonitor.mockResolvedValueOnce(Either.right(ungraded))
    sessionsMonitor.mockResolvedValue(Either.right(graded))
    gradeSession.mockResolvedValueOnce(Either.right({ gradedCount: 1 }))

    renderOnlineExam()
    await screen.findByText("Budi")
    expect(screen.getByRole("button", { name: "Nilai jawaban" })).toBeEnabled()
    expect(metric(cardFor("ABC123"), "Dinilai")).toBe("0")

    await user.click(screen.getByRole("button", { name: "Nilai jawaban" }))

    await waitFor(() => expect(gradeSession).toHaveBeenCalledWith("ses-1"))
    expect(await screen.findByText("Penilaian selesai")).toBeInTheDocument()
    expect(screen.getByText("1 jawaban dinilai")).toBeInTheDocument()
    expect(await screen.findByText("80")).toBeInTheDocument()
    await waitFor(() => expect(metric(cardFor("ABC123"), "Dinilai")).toBe("1"))
    expect(screen.getByRole("link", { name: /Buka Koreksi/i })).toHaveAttribute("href", "/correction/exam-online")
    expect(screen.getByRole("link", { name: /Lihat Analitik/i })).toHaveAttribute(
      "href",
      "/analytics?examId=exam-online"
    )
    expect(screen.getByRole("button", { name: "Nilai jawaban" })).toBeDisabled()
  })

  it("keeps the ungraded entry and shows an error toast when grading fails", async () => {
    const user = userEvent.setup()
    const session = makeSession({ effectiveStatus: "open", submittedCount: 1 })
    const monitor = makeMonitorResponse(session, [
      makeStudent({
        id: "ss-1" as never,
        studentName: "Budi",
        state: "submitted",
        answeredCount: 5,
        score: null,
        submittedAt: "2026-12-30T01:30:00.000Z"
      })
    ])
    sessionsList.mockResolvedValue(Either.right([session]))
    sessionsMonitor.mockResolvedValue(Either.right(monitor))
    gradeSession.mockResolvedValueOnce(
      Either.left(new ApiClientError({ message: "Grading save failed", code: "DATABASE_ERROR", status: 500 }))
    )

    renderOnlineExam()
    await screen.findByText("Budi")
    await user.click(screen.getByRole("button", { name: "Nilai jawaban" }))

    expect(await screen.findByText("Gagal menilai jawaban")).toBeInTheDocument()
    expect(screen.queryByText("Penilaian selesai")).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Buka Koreksi/i })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Nilai jawaban" })).toBeEnabled()
  })

  it("asks for confirmation before closing and cancels without closing", async () => {
    const user = userEvent.setup()
    const session = makeSession({ effectiveStatus: "open" })
    renderSession(session)
    await screen.findByText("Belum ada siswa")

    await user.click(screen.getByRole("button", { name: "Tutup sesi" }))
    expect(
      screen.getByText(
        "Siswa tidak bisa lagi menyimpan atau mengumpulkan jawaban. Jawaban terakhir yang tersimpan tetap dinilai."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Ya, tutup sekarang" })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Batal" }))

    expect(screen.queryByRole("button", { name: "Ya, tutup sekarang" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Tutup sesi" })).toBeInTheDocument()
    expect(sessionsClose).not.toHaveBeenCalled()
  })

  it("closes the session after confirmation and keeps saved expired work gradable", async () => {
    const user = userEvent.setup()
    const openSession = makeSession({ effectiveStatus: "open" })
    const closedSession = makeSession({ effectiveStatus: "closed", status: "closed" })
    const expiredSaved = makeStudent({
      id: "ss-9" as never,
      studentName: "Dodi",
      identifier: "09",
      state: "expired",
      answeredCount: 3,
      score: null
    })
    sessionsList.mockResolvedValueOnce(Either.right([openSession]))
    sessionsList.mockResolvedValue(Either.right([closedSession]))
    sessionsMonitor.mockResolvedValueOnce(Either.right(makeMonitorResponse(openSession)))
    sessionsMonitor.mockResolvedValue(Either.right(makeMonitorResponse(closedSession, [expiredSaved])))
    sessionsClose.mockResolvedValueOnce(Either.right(closedSession))

    renderOnlineExam()
    await screen.findByText("Belum ada siswa")
    expect(screen.getByRole("button", { name: "Nilai jawaban" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Tutup sesi" }))
    await user.click(screen.getByRole("button", { name: "Ya, tutup sekarang" }))

    await waitFor(() => expect(sessionsClose).toHaveBeenCalledWith("ses-1"))
    expect(
      await screen.findByText("Sesi selesai. Nilai jawaban yang terkumpul atau tersimpan.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Tutup sesi" })).not.toBeInTheDocument()
    expect(within(cardFor("ABC123")).getByText("Selesai")).toBeInTheDocument()
    expect(await screen.findByText("Dodi")).toBeInTheDocument()
    const dodi = rowFor("Dodi")
    expect(within(dodi).getByText("Waktu habis")).toBeInTheDocument()
    expect(within(dodi).getByText("3/5")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "Nilai jawaban" })).toBeEnabled())
  })

  it("keeps the session open and shows an error toast when closing fails", async () => {
    const user = userEvent.setup()
    const session = makeSession({ effectiveStatus: "open" })
    sessionsClose.mockResolvedValueOnce(
      Either.left(new ApiClientError({ message: "boom", code: "DATABASE_ERROR", status: 500 }))
    )
    renderSession(session)
    await screen.findByText("Belum ada siswa")

    await user.click(screen.getByRole("button", { name: "Tutup sesi" }))
    await user.click(screen.getByRole("button", { name: "Ya, tutup sekarang" }))

    expect(await screen.findByText("Gagal menutup sesi")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Ya, tutup sekarang" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Tutup sesi" })).toBeInTheDocument()
    expect(within(cardFor("ABC123")).getByText("Berlangsung")).toBeInTheDocument()
  })
})

describe("teacher online exam — public bank warning", () => {
  it("warns about public bank exposure and hides the sheet from Bank Soal", async () => {
    const user = userEvent.setup()
    bankGetSheet.mockResolvedValue(Either.right(makeBankSheet("exam-online", true)))
    bankUpdateSheet.mockResolvedValueOnce(Either.right(makeBankSheet("exam-online", false)))

    renderOnlineExam(makeFinalExam({ bankedAt: "2026-12-28T00:00:00.000Z" }))

    expect(await screen.findByText(/Lembar ini tampil di Bank Soal publik/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Sembunyikan dari Bank Soal" }))

    await waitFor(() => expect(bankUpdateSheet).toHaveBeenCalledWith("exam-online", { isPublic: false }))
    expect(await screen.findByText("Lembar ini sudah disembunyikan dari Bank Soal publik.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Sembunyikan dari Bank Soal" })).not.toBeInTheDocument()
  })

  it("keeps the bank warning and shows an error toast when hiding fails", async () => {
    const user = userEvent.setup()
    bankGetSheet.mockResolvedValue(Either.right(makeBankSheet("exam-online", true)))
    bankUpdateSheet.mockResolvedValueOnce(
      Either.left(new ApiClientError({ message: "boom", code: "DATABASE_ERROR", status: 500 }))
    )

    renderOnlineExam(makeFinalExam({ bankedAt: "2026-12-28T00:00:00.000Z" }))
    const hideButton = await screen.findByRole("button", { name: "Sembunyikan dari Bank Soal" })

    await user.click(hideButton)

    expect(await screen.findByText("Gagal menyembunyikan lembar")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Sembunyikan dari Bank Soal" })).toBeEnabled()
    expect(screen.getByText(/Lembar ini tampil di Bank Soal publik/)).toBeInTheDocument()
  })

  it("does not warn when the sheet is not public in the bank", async () => {
    bankGetSheet.mockResolvedValue(Either.right(makeBankSheet("exam-online", false)))

    renderOnlineExam(makeFinalExam({ bankedAt: "2026-12-28T00:00:00.000Z" }))
    await waitFor(() => expect(bankGetSheet).toHaveBeenCalledWith("exam-online"))
    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.queryByText(/Lembar ini tampil di Bank Soal publik/)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Sembunyikan dari Bank Soal" })).not.toBeInTheDocument()
  })
})
