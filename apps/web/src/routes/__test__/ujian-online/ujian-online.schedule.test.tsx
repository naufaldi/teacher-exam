import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Either } from "effect"
import { describe, expect, it, vi } from "vitest"

import { ApiClientError } from "../../../lib/api-errors.js"
import {
  classesList,
  examsGet,
  getOnlineExamLoader,
  makeClass,
  makeFinalExam,
  makeMonitorResponse,
  makeSession,
  makeStudent,
  renderOnlineExam,
  routeFlags,
  sessionsCreate,
  sessionsList,
  sessionsMonitor,
  stubClipboard
} from "./setup.js"

function metric(card: HTMLElement, label: string): string | null {
  const dt = within(card).getByText(label)
  return dt.parentElement?.querySelector("dd")?.textContent ?? null
}

function sessionCard(code: string): HTMLElement {
  const item = screen.getByText(code).closest("li")
  if (!item) throw new Error(`no session card for ${code}`)
  return item
}

async function chooseClass(name: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Kelas" }))
  fireEvent.click(await screen.findByRole("option", { name }))
}

describe("teacher online exam — entry and scheduling", () => {
  it("shows Segera hadir and reads no delivery data when the feature is off", () => {
    routeFlags.deliveryEnabled = false
    renderOnlineExam()

    expect(screen.getByText("Segera hadir")).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Jadwalkan sesi" })).not.toBeInTheDocument()
    expect(sessionsList).not.toHaveBeenCalled()
    expect(classesList).not.toHaveBeenCalled()
  })

  it("tells the teacher to finalize a draft exam before scheduling", async () => {
    renderOnlineExam(makeFinalExam({ status: "draft" }))

    expect(screen.getByText("Bahasa Indonesia · Kelas 5 · 5 soal")).toBeInTheDocument()
    expect(screen.getByText("Finalisasi lembar dulu")).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Jadwalkan sesi" })).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Sesi" })).not.toBeInTheDocument()
    await act(async () => {
      await Promise.resolve()
    })
  })

  it("asks the teacher to create a class when none exists", async () => {
    classesList.mockResolvedValueOnce(Either.right([]))
    renderOnlineExam()

    expect(await screen.findByText("Buat kelas dulu")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Buka Kelas" })).toHaveAttribute("href", "/kelas")
    expect(screen.queryByRole("button", { name: "Jadwalkan" })).not.toBeInTheDocument()
  })

  it("schedules the selected class, posts ISO times, and opens the new session monitor", async () => {
    const user = userEvent.setup()
    const created = makeSession({
      id: "ses-new" as never,
      classId: "cls-2" as never,
      className: "Kelas 6B",
      sessionCode: "NEW123"
    })
    classesList.mockResolvedValue(Either.right([
      makeClass(),
      makeClass({ id: "cls-2" as never, name: "Kelas 6B" })
    ]))
    sessionsList.mockResolvedValueOnce(Either.right([]))
    sessionsList.mockResolvedValue(Either.right([created]))
    sessionsCreate.mockResolvedValueOnce(Either.right(created))
    sessionsMonitor.mockResolvedValue(Either.right(makeMonitorResponse(created)))

    renderOnlineExam()
    await screen.findByRole("heading", { name: "Jadwalkan sesi" })
    await chooseClass("Kelas 6B")
    fireEvent.change(screen.getByLabelText("Dibuka"), { target: { value: "2026-12-30T09:00" } })
    fireEvent.change(screen.getByLabelText("Ditutup"), { target: { value: "2026-12-30T11:30" } })
    fireEvent.change(screen.getByLabelText("Durasi per siswa (menit)"), { target: { value: "90" } })
    await user.click(screen.getByRole("button", { name: "Jadwalkan" }))

    await waitFor(() => {
      expect(sessionsCreate).toHaveBeenCalledWith("exam-online", {
        classId: "cls-2",
        opensAt: new Date("2026-12-30T09:00").toISOString(),
        closesAt: new Date("2026-12-30T11:30").toISOString(),
        durationMinutes: 90
      })
    })
    expect(await screen.findByText("Sesi dijadwalkan")).toBeInTheDocument()
    expect(screen.getByText("Kode NEW123")).toBeInTheDocument()
    expect(await screen.findByRole("heading", { name: "Pantau sesi NEW123" })).toBeInTheDocument()
    expect(sessionsMonitor).toHaveBeenCalledWith("ses-new")
    expect(within(sessionCard("NEW123")).getByRole("button", { name: "Sedang dipantau" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("rejects a close time that is not after the open time without calling the API", async () => {
    const user = userEvent.setup()
    renderOnlineExam()
    await screen.findByRole("heading", { name: "Jadwalkan sesi" })

    fireEvent.change(screen.getByLabelText("Dibuka"), { target: { value: "2026-12-30T10:00" } })
    fireEvent.change(screen.getByLabelText("Ditutup"), { target: { value: "2026-12-30T09:00" } })
    await user.click(screen.getByRole("button", { name: "Jadwalkan" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("Waktu tutup harus setelah waktu buka.")
    expect(sessionsCreate).not.toHaveBeenCalled()
  })

  it("requires a class choice when the teacher owns several classes", async () => {
    const user = userEvent.setup()
    classesList.mockResolvedValue(Either.right([
      makeClass(),
      makeClass({ id: "cls-2" as never, name: "Kelas 6B" })
    ]))
    renderOnlineExam()
    await screen.findByRole("heading", { name: "Jadwalkan sesi" })

    await user.click(screen.getByRole("button", { name: "Jadwalkan" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("Pilih kelas yang akan mengikuti ujian.")
    expect(sessionsCreate).not.toHaveBeenCalled()
  })

  it("rejects a non-positive or fractional duration", async () => {
    const user = userEvent.setup()
    renderOnlineExam()
    await screen.findByRole("heading", { name: "Jadwalkan sesi" })

    fireEvent.change(screen.getByLabelText("Durasi per siswa (menit)"), { target: { value: "0" } })
    await user.click(screen.getByRole("button", { name: "Jadwalkan" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Durasi minimal 1 menit.")

    fireEvent.change(screen.getByLabelText("Durasi per siswa (menit)"), { target: { value: "1.5" } })
    await user.click(screen.getByRole("button", { name: "Jadwalkan" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Durasi minimal 1 menit.")
    expect(sessionsCreate).not.toHaveBeenCalled()
  })

  it("shows a short API validation message and falls back to a generic error for other failures", async () => {
    const user = userEvent.setup()
    sessionsCreate.mockResolvedValueOnce(
      Either.left(new ApiClientError({ message: "Tanggal sesi tidak valid", code: "BAD_REQUEST", status: 400 }))
    )
    sessionsCreate.mockResolvedValueOnce(
      Either.left(new ApiClientError({ message: "Class cls-1 not found", code: "NOT_FOUND", status: 404 }))
    )
    renderOnlineExam()
    await screen.findByRole("heading", { name: "Jadwalkan sesi" })

    await user.click(screen.getByRole("button", { name: "Jadwalkan" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Tanggal sesi tidak valid")

    await waitFor(() => expect(screen.getByRole("button", { name: "Jadwalkan" })).toBeEnabled())
    await user.click(screen.getByRole("button", { name: "Jadwalkan" }))
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Gagal menjadwalkan sesi. Coba lagi.")
    })
    expect(screen.getByRole("button", { name: "Jadwalkan" })).toBeEnabled()
    expect(sessionsList).toHaveBeenCalledTimes(1)
  })

  it("fails the loader for a foreign or missing exam instead of rendering its page", async () => {
    const notFound = new ApiClientError({ message: "Exam foreign not found", code: "NOT_FOUND", status: 404 })
    examsGet.mockResolvedValueOnce(Either.left(notFound))

    await expect(getOnlineExamLoader()({ params: { examId: "foreign-exam" } })).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND"
    })
    expect(examsGet).toHaveBeenCalledWith("foreign-exam")
  })
})

describe("teacher online exam — session list and sharing", () => {
  it("lists session cards with bound status and counts, selecting the first session", async () => {
    const scheduled = makeSession()
    const open = makeSession({
      id: "ses-2" as never,
      sessionCode: "DEF456",
      className: "Kelas 5B",
      effectiveStatus: "open",
      joinedCount: 3,
      submittedCount: 2,
      gradedCount: 1
    })
    const closed = makeSession({
      id: "ses-3" as never,
      sessionCode: "GHI789",
      className: null,
      status: "closed",
      effectiveStatus: "closed",
      joinedCount: 4,
      submittedCount: 4,
      gradedCount: 4
    })
    sessionsList.mockResolvedValue(Either.right([scheduled, open, closed]))
    sessionsMonitor.mockResolvedValue(Either.right(makeMonitorResponse(scheduled)))

    renderOnlineExam()
    await screen.findByText("ABC123")
    await screen.findByRole("heading", { name: "Pantau sesi ABC123" })
    expect(sessionsList).toHaveBeenCalledWith("exam-online")
    expect(sessionsMonitor).toHaveBeenCalledWith("ses-1")

    const first = sessionCard("ABC123")
    expect(within(first).getByText("Terjadwal")).toBeInTheDocument()
    expect(within(first).getByText(/Kelas 5A/)).toBeInTheDocument()
    expect(metric(first, "Bergabung")).toBe("0")
    expect(metric(first, "Terkumpul")).toBe("0")
    expect(metric(first, "Dinilai")).toBe("0")
    expect(within(first).getByRole("button", { name: "Sedang dipantau" })).toHaveAttribute("aria-pressed", "true")

    const second = sessionCard("DEF456")
    expect(within(second).getByText("Berlangsung")).toBeInTheDocument()
    expect(within(second).getByText(/Kelas 5B/)).toBeInTheDocument()
    expect(metric(second, "Bergabung")).toBe("3")
    expect(metric(second, "Terkumpul")).toBe("2")
    expect(metric(second, "Dinilai")).toBe("1")
    expect(within(second).getByRole("button", { name: "Pantau" })).toHaveAttribute("aria-pressed", "false")

    const third = sessionCard("GHI789")
    expect(within(third).getByText("Selesai")).toBeInTheDocument()
    expect(within(third).getByText(/^Kelas ·/)).toBeInTheDocument()
    expect(metric(third, "Bergabung")).toBe("4")
    expect(metric(third, "Terkumpul")).toBe("4")
    expect(metric(third, "Dinilai")).toBe("4")
  })

  it("shows the empty-session guidance when the exam has no sessions", async () => {
    renderOnlineExam()

    expect(await screen.findByText(/Belum ada sesi\. Jadwalkan sesi di atas/)).toBeInTheDocument()
    expect(sessionsMonitor).not.toHaveBeenCalled()
  })

  it("lets the teacher retry when sessions fail to load", async () => {
    sessionsList.mockResolvedValueOnce(
      Either.left(new ApiClientError({ message: "boom", code: "DATABASE_ERROR", status: 500 }))
    )
    sessionsList.mockResolvedValue(Either.right([makeSession()]))

    renderOnlineExam()
    expect(await screen.findByText("Gagal memuat sesi.")).toBeInTheDocument()
    expect(sessionsMonitor).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }))

    expect(await screen.findByText("ABC123")).toBeInTheDocument()
    expect(sessionsList).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole("heading", { name: "Pantau sesi ABC123" })).toBeInTheDocument()
    expect(sessionsMonitor).toHaveBeenCalledWith("ses-1")
  })

  it("copies the student session link", async () => {
    const user = userEvent.setup()
    const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined)
    stubClipboard(writeText)
    sessionsList.mockResolvedValue(Either.right([makeSession()]))

    renderOnlineExam()
    await screen.findByRole("heading", { name: "Pantau sesi ABC123" })
    await user.click(within(sessionCard("ABC123")).getByRole("button", { name: "Salin tautan" }))

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/ujian/ABC123`)
    expect(await screen.findByText("Tautan disalin")).toBeInTheDocument()
  })

  it("shows the link manually when clipboard access is denied", async () => {
    const user = userEvent.setup()
    const writeText = vi.fn<(value: string) => Promise<void>>().mockRejectedValue(new Error("clipboard denied"))
    stubClipboard(writeText)
    sessionsList.mockResolvedValue(Either.right([makeSession()]))

    renderOnlineExam()
    await screen.findByRole("heading", { name: "Pantau sesi ABC123" })
    await user.click(within(sessionCard("ABC123")).getByRole("button", { name: "Salin tautan" }))

    expect(await screen.findByText("Salin manual")).toBeInTheDocument()
    expect(screen.getByText(`${window.location.origin}/ujian/ABC123`)).toBeInTheDocument()
  })

  it("switches the monitor to the session the teacher chooses", async () => {
    const user = userEvent.setup()
    const first = makeSession()
    const second = makeSession({ id: "ses-2" as never, sessionCode: "DEF456", className: "Kelas 5B" })
    sessionsList.mockResolvedValue(Either.right([first, second]))
    sessionsMonitor.mockImplementation((sessionId: string) =>
      Promise.resolve(
        Either.right(
          sessionId === "ses-1"
            ? makeMonitorResponse(first, [makeStudent({ studentName: "Budi" })])
            : makeMonitorResponse(second, [makeStudent({ studentName: "Siti" })])
        )
      )
    )

    renderOnlineExam()
    expect(await screen.findByRole("heading", { name: "Pantau sesi ABC123" })).toBeInTheDocument()
    expect(await screen.findByText("Budi")).toBeInTheDocument()

    await user.click(within(sessionCard("DEF456")).getByRole("button", { name: "Pantau" }))

    expect(await screen.findByRole("heading", { name: "Pantau sesi DEF456" })).toBeInTheDocument()
    expect(await screen.findByText("Siti")).toBeInTheDocument()
    expect(screen.queryByText("Budi")).not.toBeInTheDocument()
    expect(sessionsMonitor).toHaveBeenCalledWith("ses-2")
    expect(within(sessionCard("DEF456")).getByRole("button", { name: "Sedang dipantau" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(within(sessionCard("ABC123")).getByRole("button", { name: "Pantau" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
  })
})
