import type * as TanStackRouter from "@tanstack/react-router"
import { ToastProvider } from "@teacher-exam/ui"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Either } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Route } from "../ujian.$code.js"

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const orig = await importOriginal<typeof TanStackRouter>()
  const routeObj = {
    options: {} as Record<string, unknown>,
    useParams: () => ({ code: "ABC123" }),
    useLoaderData: () => ({}),
    useSearch: () => ({})
  }
  return {
    ...orig,
    createFileRoute: () => (opts: Record<string, unknown>) => {
      routeObj.options = opts
      return routeObj
    },
    Link: ({
      children,
      to
    }: {
      children: React.ReactNode
      to: string
    }) => <a href={to}>{children}</a>,
    useNavigate: () => vi.fn()
  }
})

const getMock = vi.fn()
const startMock = vi.fn()
const submitMock = vi.fn()
const saveMock = vi.fn()

vi.mock("../../lib/api.js", () => ({
  api: {
    sessions: {
      public: {
        get: (...args: Array<unknown>) => getMock(...args),
        start: (...args: Array<unknown>) => startMock(...args),
        submit: (...args: Array<unknown>) => submitMock(...args),
        saveAnswers: (...args: Array<unknown>) => saveMock(...args)
      }
    }
  },
  unwrapApiEither: (result: { _tag: "Right"; right: unknown }) => result.right
}))

const OPEN = new Date(Date.now() - 60 * 60_000).toISOString()
const CLOSE = new Date(Date.now() + 60 * 60_000).toISOString()

function makeDetail(overrides: Record<string, unknown> = {}) {
  return {
    sessionCode: "ABC123",
    title: "Latihan IPAS",
    subject: "ipas",
    grade: 5,
    durationMinutes: 60,
    opensAt: OPEN,
    closesAt: CLOSE,
    status: "open",
    questions: [
      {
        id: "q-1",
        number: 1,
        _tag: "mcq_single",
        text: "Berapa 2 + 2?",
        options: { a: "3", b: "4", c: "5", d: "6" }
      }
    ],
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  saveMock.mockResolvedValue(Either.right({ ok: true, savedAt: new Date().toISOString() }))
})

function makeAttempt(overrides: Record<string, unknown> = {}) {
  const serverNow = new Date().toISOString()
  return {
    id: "ss-1",
    sessionId: "ses-1",
    studentId: null,
    studentName: "Budi",
    identifier: null,
    token: "tok-1",
    joinedAt: OPEN,
    submittedAt: null,
    deadlineAt: new Date(Date.parse(serverNow) + 10 * 60_000).toISOString(),
    serverNow,
    answers: {},
    ...overrides
  }
}

function renderRoute() {
  const Component = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  return render(
    <ToastProvider>
      <Component />
    </ToastProvider>
  )
}

describe("Ujian take-exam route", () => {
  it("renders the exam heading and start form (questions gated until start)", async () => {
    getMock.mockResolvedValue(Either.right(makeDetail({ subject: "IPAS" })))
    renderRoute()
    expect(await screen.findByRole("heading", { name: "IPAS · Kelas 5" })).toBeInTheDocument()
    expect(await screen.findByRole("button", { name: /mulai/i })).toBeInTheDocument()
  })

  it("names the exam by subject and grade instead of the teacher's internal sheet title", async () => {
    getMock.mockResolvedValue(
      Either.right(makeDetail({ title: "Bahasa Indonesia / Kelas 5 / formatif", subject: "Bahasa Indonesia" }))
    )
    renderRoute()
    expect(await screen.findByRole("heading", { name: "Bahasa Indonesia · Kelas 5" })).toBeInTheDocument()
    expect(screen.queryByText(/formatif/)).not.toBeInTheDocument()
  })

  it("loads the questions once a scheduled session opens", async () => {
    const opensAt = new Date(Date.now() + 400).toISOString()
    getMock
      .mockResolvedValueOnce(Either.right(makeDetail({ opensAt, questions: [] })))
      .mockResolvedValue(Either.right(makeDetail({ opensAt })))
    renderRoute()
    expect(await screen.findByRole("heading", { name: /belum dibuka/i })).toBeInTheDocument()
    expect(await screen.findByText(/1 soal/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(getMock).toHaveBeenCalledTimes(2)
  })

  it("starts the session and enrolls the student", async () => {
    const user = userEvent.setup()
    getMock.mockResolvedValue(Either.right(makeDetail()))
    startMock.mockResolvedValue(Either.right(makeAttempt()))

    renderRoute()
    const nameInput = await screen.findByLabelText(/nama/i)
    await user.type(nameInput, "Budi")
    await user.click(screen.getByRole("button", { name: /^mulai$/i }))

    await waitFor(() => expect(startMock).toHaveBeenCalled())
  })

  it("submits the student's selected answers after enrolling", async () => {
    const user = userEvent.setup()
    getMock.mockResolvedValue(Either.right(makeDetail()))
    startMock.mockResolvedValue(Either.right(makeAttempt()))
    submitMock.mockResolvedValue(Either.right({ ok: true }))

    renderRoute()
    await user.type(await screen.findByLabelText(/nama/i), "Budi")
    await user.click(screen.getByRole("button", { name: /^mulai$/i }))
    await waitFor(() => expect(startMock).toHaveBeenCalled())

    const radios = await screen.findAllByRole("radio")
    const firstRadio = radios[0]
    if (!firstRadio) throw new Error("no radio rendered")
    await user.click(firstRadio)
    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() =>
      expect(submitMock).toHaveBeenCalledWith("ABC123", {
        token: "tok-1",
        answers: { "q-1": { _tag: "mcq_single", answer: "a" } }
      })
    )
  })

  it("shows expired notice when window is closed", async () => {
    getMock.mockResolvedValue(
      Either.right(
        makeDetail({
          status: "closed",
          opensAt: "2020-01-01T08:00:00.000Z",
          closesAt: "2020-01-01T10:00:00.000Z"
        })
      )
    )
    renderRoute()
    expect(await screen.findByRole("heading", { name: /berakhir/i })).toBeInTheDocument()
  })

  it("shows a not-yet-open notice and no start button before the window opens", async () => {
    getMock.mockResolvedValue(
      Either.right(makeDetail({ opensAt: new Date(Date.now() + 30 * 60_000).toISOString() }))
    )
    renderRoute()
    expect(await screen.findByRole("heading", { name: /belum dibuka/i })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^mulai$/i })).not.toBeInTheDocument()
  })

  it("remembers the attempt token after starting", async () => {
    const user = userEvent.setup()
    getMock.mockResolvedValue(Either.right(makeDetail()))
    startMock.mockResolvedValue(Either.right(makeAttempt({ token: "tok-remember" })))
    renderRoute()
    await user.type(await screen.findByLabelText(/nama/i), "Budi")
    await user.click(screen.getByRole("button", { name: /^mulai$/i }))
    await screen.findAllByRole("radio")
    expect(window.localStorage.getItem("ujian:ABC123")).toBe("tok-remember")
  })

  it("resumes after reload with saved answers and the server deadline", async () => {
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail()))
    startMock.mockResolvedValue(
      Either.right(makeAttempt({ answers: { "q-1": { _tag: "mcq_single", answer: "b" } } }))
    )
    renderRoute()
    const radios = await screen.findAllByRole("radio")
    expect(startMock).toHaveBeenCalledWith("ABC123", { token: "tok-1" })
    expect(radios[1]).toBeChecked()
    expect(screen.queryByLabelText(/nama/i)).not.toBeInTheDocument()
    expect(await screen.findByText(/^(10:00|09:59)$/)).toBeInTheDocument()
  })

  it("shows the submitted state when a reloaded attempt was already submitted", async () => {
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail()))
    startMock.mockResolvedValue(Either.right(makeAttempt({ submittedAt: OPEN })))
    renderRoute()
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
  })

  it("autosaves an answer to the server", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail()))
    startMock.mockResolvedValue(Either.right(makeAttempt()))
    renderRoute()
    const radios = await screen.findAllByRole("radio")
    const third = radios[2]
    if (!third) throw new Error("no radio rendered")
    await user.click(third)
    await waitFor(
      () =>
        expect(saveMock).toHaveBeenCalledWith("ABC123", {
          token: "tok-1",
          answers: { "q-1": { _tag: "mcq_single", answer: "c" } }
        }),
      { timeout: 4000 }
    )
  })

  it("keeps the stored attempt and offers a retry when resuming fails for a non-404 reason", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail()))
    startMock.mockResolvedValueOnce(Either.left({ _tag: "NetworkClientError", message: "offline" }))
    startMock.mockResolvedValueOnce(Either.right(makeAttempt()))
    renderRoute()
    const retry = await screen.findByRole("button", { name: /coba lagi/i })
    expect(screen.queryByLabelText(/nama/i)).not.toBeInTheDocument()
    expect(window.localStorage.getItem("ujian:ABC123")).toBe("tok-1")
    await user.click(retry)
    expect(await screen.findAllByRole("radio")).toHaveLength(4)
    expect(startMock).toHaveBeenLastCalledWith("ABC123", { token: "tok-1" })
  })
})
