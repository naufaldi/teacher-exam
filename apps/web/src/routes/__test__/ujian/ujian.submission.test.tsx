import { act, fireEvent, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { apiError, button, deferred, offline, sequence } from "../../../__test__/render-route.js"
import {
  attempt,
  detail,
  GET,
  inMs,
  many,
  marks,
  MULTI,
  next,
  one,
  pick,
  resume,
  SINGLE,
  START,
  SUBMIT,
  submit,
  TRUE_FALSE
} from "./setup.js"

const FAILED = "Gagal mengumpulkan jawaban. Periksa koneksi lalu coba lagi."
const ALL = detail({ questions: [SINGLE, MULTI, TRUE_FALSE] })
const B = { "q-1": one("b") }

describe("student submissions at the API boundary", () => {
  it("submits every supported answer type exactly as selected", async () => {
    const { expectSubmitted } = await resume({ [GET]: ALL })
    await pick(1)
    await next()
    await pick(0, 2)
    await next()
    expect(await pick(0, 4)).toHaveLength(6)
    const group = screen.getByRole("radiogroup", { name: "Air mendidih di 50 C" })
    fireEvent.click(within(group).getByRole("radio", { name: "Salah" }))
    await submit()
    await expectSubmitted({ ...B, "q-2": many("a", "c"), "q-3": marks(true, false, true) })
  })

  it("omits a cleared multi-select and sends a partial true/false answer", async () => {
    const { expectSubmitted } = await resume({ [GET]: ALL })
    await pick(1)
    await next()
    for (const box of await pick(0, 2, 0, 2)) expect(box).not.toBeChecked()
    await next()
    await pick(3)
    await submit()
    await expectSubmitted({ ...B, "q-3": marks(null, false, null) })
  })

  it("resumes a saved partial true/false answer and submits it unchanged", async () => {
    const answers = { "q-3": marks(null, false, null) }
    const { expectSubmitted } = await resume({
      [GET]: detail({ questions: [TRUE_FALSE] }),
      [START]: attempt({ answers })
    })
    const inputs = await pick()
    expect(inputs).toHaveLength(6)
    expect(inputs[3]).toBeChecked()
    expect(inputs[0]).not.toBeChecked()
    await submit()
    await expectSubmitted(answers)
  })

  it.each([["accepted", { ok: true }], ["already submitted (409)", apiError(409, "Session already submitted")]])(
    "keeps the attempt open after a submit error and resends it until %s",
    async (_, retry) => {
      const { expectSubmitted, sent } = await resume({ [SUBMIT]: sequence(offline, retry) })
      await pick(1)
      await submit()
      await screen.findByText(FAILED)
      expect(screen.queryByRole("heading", { name: /jawaban terkumpul/i })).toBeNull()
      expect(sent(SUBMIT)).toHaveLength(1)
      await submit()
      await expectSubmitted(B, 2)
      expect(screen.queryByText(/gagal mengumpulkan/i)).toBeNull()
    }
  )

  it("auto-submits at the server deadline and lets the student retry a failure", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    const saved = { "q-2": many("a", "c"), "q-3": marks(true, false, true) }
    const { expectSubmitted, sent } = await resume({
      [GET]: ALL,
      [START]: attempt({ deadlineAt: inMs(3000), answers: saved }),
      [SUBMIT]: sequence(offline, { ok: true })
    })
    await pick(1)
    expect(sent(SUBMIT)).toEqual([])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    await screen.findByText(FAILED)
    expect(screen.queryByRole("heading", { name: /jawaban terkumpul/i })).toBeNull()
    await next()
    await next()
    await submit()
    await expectSubmitted({ ...B, ...saved }, 2)
  })

  it("sends one submit request when Kumpulkan is clicked twice", async () => {
    const pending = deferred()
    const { expectSubmitted } = await resume({ [SUBMIT]: pending.handler })
    await pick(1)
    const target = button(/kumpulkan/i)
    fireEvent.click(target)
    fireEvent.click(target)
    pending.resolve({ ok: true })
    await expectSubmitted(B)
  })

  it("shows the time-up notice when the session closed before submitting", async () => {
    await resume({ [SUBMIT]: apiError(403, "closed", "SESSION_CLOSED") })
    await submit()
    await screen.findByRole("heading", { name: "Waktu habis" })
  })
})
