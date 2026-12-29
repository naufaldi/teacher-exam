import type * as TanStackRouter from "@tanstack/react-router"
import { SubmitSessionInputSchema } from "@teacher-exam/shared"
import { ToastProvider } from "@teacher-exam/ui"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Either, Schema } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiClientError, NetworkClientError } from "../../lib/api-errors.js"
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

const SINGLE = {
  id: "q-1",
  number: 1,
  _tag: "mcq_single",
  text: "Berapa 2 + 2?",
  options: { a: "3", b: "4", c: "5", d: "6" }
}
const MULTI = {
  id: "q-2",
  number: 2,
  _tag: "mcq_multi",
  text: "Pilih bilangan genap",
  options: { a: "2", b: "3", c: "4", d: "5" }
}
const TRUE_FALSE = {
  id: "q-3",
  number: 3,
  _tag: "true_false",
  text: "Tentukan benar atau salah",
  statements: [
    { text: "Air membeku di 0 C" },
    { text: "Air mendidih di 50 C" },
    { text: "Bumi mengelilingi Matahari" }
  ]
}

function makeDetail(overrides: Record<string, unknown> = {}) {
  return {
    sessionCode: "ABC123",
    title: "Latihan IPAS",
    subject: "IPAS",
    grade: 5,
    durationMinutes: 60,
    opensAt: OPEN,
    closesAt: CLOSE,
    status: "open",
    questions: [SINGLE, MULTI, TRUE_FALSE],
    ...overrides
  }
}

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

function resumeWithStart(attempt: Record<string, unknown> = makeAttempt()): void {
  window.localStorage.setItem("ujian:ABC123", "tok-1")
  getMock.mockResolvedValue(Either.right(makeDetail()))
  startMock.mockResolvedValue(Either.right(attempt))
}

function decodeSubmittedPayload(callIndex = 0): unknown {
  const payload = submitMock.mock.calls[callIndex]?.[1]
  const decoded = Schema.decodeUnknownEither(SubmitSessionInputSchema)(JSON.parse(JSON.stringify(payload)))
  expect(Either.isRight(decoded)).toBe(true)
  return Either.isRight(decoded) ? decoded.right : null
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
  saveMock.mockResolvedValue(Either.right({ ok: true, savedAt: new Date().toISOString() }))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("student submissions at the API boundary", () => {
  it("submits every supported answer type exactly as the student selected", async () => {
    const user = userEvent.setup()
    resumeWithStart()
    submitMock.mockResolvedValue(Either.right({ ok: true }))

    renderRoute()
    const single = await screen.findAllByRole("radio")
    await user.click(single[1]!)
    await user.click(screen.getByRole("button", { name: /berikutnya/i }))

    const multi = await screen.findAllByRole("checkbox")
    await user.click(multi[0]!)
    await user.click(multi[2]!)
    await user.click(screen.getByRole("button", { name: /berikutnya/i }))

    const trueFalse = await screen.findAllByRole("radio")
    expect(trueFalse).toHaveLength(6)
    await user.click(trueFalse[0]!)
    const statement = screen.getByRole("radiogroup", { name: "Air mendidih di 50 C" })
    await user.click(within(statement).getByRole("radio", { name: "Salah" }))
    await user.click(trueFalse[4]!)
    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1))
    expect(submitMock).toHaveBeenCalledWith("ABC123", {
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" },
        "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
        "q-3": { _tag: "true_false", answers: [true, false, true] }
      }
    })
    expect(decodeSubmittedPayload()).toEqual({
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" },
        "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
        "q-3": { _tag: "true_false", answers: [true, false, true] }
      }
    })
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
  })

  it("auto-submits the current answers when the server deadline arrives without a click", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    const base = new Date()
    vi.setSystemTime(base)
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(
      Either.right(
        makeDetail({
          opensAt: new Date(base.getTime() - 60 * 60_000).toISOString(),
          closesAt: new Date(base.getTime() + 60 * 60_000).toISOString()
        })
      )
    )
    startMock.mockResolvedValue(
      Either.right(
        makeAttempt({
          serverNow: base.toISOString(),
          deadlineAt: new Date(base.getTime() + 3000).toISOString(),
          answers: {
            "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
            "q-3": { _tag: "true_false", answers: [true, false, true] }
          }
        })
      )
    )
    submitMock.mockResolvedValue(Either.right({ ok: true }))

    renderRoute()
    const radios = await screen.findAllByRole("radio")
    await user.click(radios[1]!)
    expect(submitMock).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1))
    expect(submitMock).toHaveBeenCalledWith("ABC123", {
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" },
        "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
        "q-3": { _tag: "true_false", answers: [true, false, true] }
      }
    })
    expect(decodeSubmittedPayload()).toEqual({
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" },
        "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
        "q-3": { _tag: "true_false", answers: [true, false, true] }
      }
    })
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
  })

  it("keeps the attempt open after a submit error and resends the answers on retry", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail({ questions: [SINGLE] })))
    startMock.mockResolvedValue(Either.right(makeAttempt()))
    submitMock
      .mockResolvedValueOnce(Either.left(new NetworkClientError({ message: "offline" })))
      .mockResolvedValueOnce(Either.right({ ok: true }))

    renderRoute()
    const radios = await screen.findAllByRole("radio")
    await user.click(radios[1]!)
    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    expect(
      await screen.findByText("Gagal mengumpulkan jawaban. Periksa koneksi lalu coba lagi.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: /jawaban terkumpul/i })).not.toBeInTheDocument()
    expect(submitMock).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(2))
    const expected = {
      token: "tok-1",
      answers: { "q-1": { _tag: "mcq_single", answer: "b" } }
    }
    expect(submitMock).toHaveBeenNthCalledWith(1, "ABC123", expected)
    expect(submitMock).toHaveBeenNthCalledWith(2, "ABC123", expected)
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
  })

  it("treats an already-submitted 409 on retry as submitted instead of an error", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail({ questions: [SINGLE] })))
    startMock.mockResolvedValue(Either.right(makeAttempt()))
    submitMock
      .mockResolvedValueOnce(Either.left(new NetworkClientError({ message: "offline" })))
      .mockResolvedValueOnce(
        Either.left(new ApiClientError({ message: "Session already submitted", code: "UNKNOWN", status: 409 }))
      )

    renderRoute()
    const radios = await screen.findAllByRole("radio")
    await user.click(radios[1]!)
    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))
    await screen.findByText("Gagal mengumpulkan jawaban. Periksa koneksi lalu coba lagi.")
    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
    expect(screen.queryByText(/gagal mengumpulkan/i)).not.toBeInTheDocument()
  })

  it("shows the submit error at the deadline and lets the student retry with the same answers", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    const base = new Date()
    vi.setSystemTime(base)
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(
      Either.right(
        makeDetail({
          questions: [SINGLE],
          opensAt: new Date(base.getTime() - 60 * 60_000).toISOString(),
          closesAt: new Date(base.getTime() + 60 * 60_000).toISOString()
        })
      )
    )
    startMock.mockResolvedValue(
      Either.right(
        makeAttempt({
          serverNow: base.toISOString(),
          deadlineAt: new Date(base.getTime() + 1000).toISOString()
        })
      )
    )
    submitMock
      .mockResolvedValueOnce(Either.left(new NetworkClientError({ message: "offline" })))
      .mockResolvedValueOnce(Either.right({ ok: true }))

    renderRoute()
    const radios = await screen.findAllByRole("radio")
    await user.click(radios[1]!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })

    expect(
      await screen.findByText("Gagal mengumpulkan jawaban. Periksa koneksi lalu coba lagi.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: /jawaban terkumpul/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(2))
    const expected = {
      token: "tok-1",
      answers: { "q-1": { _tag: "mcq_single", answer: "b" } }
    }
    expect(submitMock).toHaveBeenNthCalledWith(1, "ABC123", expected)
    expect(submitMock).toHaveBeenNthCalledWith(2, "ABC123", expected)
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
  })

  it("sends one submit request when Kumpulkan is clicked twice while the first is pending", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail({ questions: [SINGLE] })))
    startMock.mockResolvedValue(Either.right(makeAttempt()))
    let resolveSubmit!: (value: unknown) => void
    submitMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSubmit = resolve
      })
    )

    renderRoute()
    const radios = await screen.findAllByRole("radio")
    await user.click(radios[1]!)
    const button = screen.getByRole("button", { name: /kumpulkan/i })
    await user.click(button)
    await user.click(button)

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1))
    await act(async () => {
      resolveSubmit(Either.right({ ok: true }))
    })
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
    expect(submitMock).toHaveBeenCalledTimes(1)
  })
})

describe("student answers that previously produced invalid payloads", () => {
  it("omits a multi-select question after the student clears every choice", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail({ questions: [SINGLE, MULTI] })))
    startMock.mockResolvedValue(Either.right(makeAttempt()))
    submitMock.mockResolvedValue(Either.right({ ok: true }))

    renderRoute()
    const single = await screen.findAllByRole("radio")
    await user.click(single[1]!)
    await user.click(screen.getByRole("button", { name: /berikutnya/i }))

    const multi = await screen.findAllByRole("checkbox")
    await user.click(multi[0]!)
    await user.click(multi[2]!)
    await user.click(multi[0]!)
    await user.click(multi[2]!)
    expect(screen.getAllByRole("checkbox").every((box) => !(box as HTMLInputElement).checked)).toBe(true)

    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1))
    expect(submitMock).toHaveBeenCalledWith("ABC123", {
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" }
      }
    })
    expect(decodeSubmittedPayload()).toEqual({
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" }
      }
    })
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
  })

  it("submits a partially answered true_false question as a valid per-statement answer", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail({ questions: [SINGLE, TRUE_FALSE] })))
    startMock.mockResolvedValue(Either.right(makeAttempt()))
    submitMock.mockResolvedValue(Either.right({ ok: true }))

    renderRoute()
    const single = await screen.findAllByRole("radio")
    await user.click(single[1]!)
    await user.click(screen.getByRole("button", { name: /berikutnya/i }))

    const trueFalse = await screen.findAllByRole("radio")
    expect(trueFalse).toHaveLength(6)
    await user.click(trueFalse[3]!)
    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1))
    expect(submitMock).toHaveBeenCalledWith("ABC123", {
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" },
        "q-3": { _tag: "true_false", answers: [null, false, null] }
      }
    })
    expect(decodeSubmittedPayload()).toEqual({
      token: "tok-1",
      answers: {
        "q-1": { _tag: "mcq_single", answer: "b" },
        "q-3": { _tag: "true_false", answers: [null, false, null] }
      }
    })
    expect(await screen.findByRole("heading", { name: /jawaban terkumpul/i })).toBeInTheDocument()
  })

  it("resumes a saved partial true_false answer and submits it unchanged", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("ujian:ABC123", "tok-1")
    getMock.mockResolvedValue(Either.right(makeDetail({ questions: [TRUE_FALSE] })))
    startMock.mockResolvedValue(
      Either.right(
        makeAttempt({ answers: { "q-3": { _tag: "true_false", answers: [null, false, null] } } })
      )
    )
    submitMock.mockResolvedValue(Either.right({ ok: true }))

    renderRoute()
    const trueFalse = await screen.findAllByRole("radio")
    expect(trueFalse).toHaveLength(6)
    expect(trueFalse[3]).toBeChecked()
    expect(trueFalse[0]).not.toBeChecked()
    await user.click(screen.getByRole("button", { name: /kumpulkan/i }))

    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1))
    expect(submitMock).toHaveBeenCalledWith("ABC123", {
      token: "tok-1",
      answers: { "q-3": { _tag: "true_false", answers: [null, false, null] } }
    })
    expect(decodeSubmittedPayload()).toEqual({
      token: "tok-1",
      answers: { "q-3": { _tag: "true_false", answers: [null, false, null] } }
    })
  })
})
