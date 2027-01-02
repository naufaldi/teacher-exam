import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, click, fill, offline, sequence } from "../../../__test__/render-route.js"
import { attempt, detail, GET, HOUR, inMs, one, open, pick, resume, SAVE, START, storedToken, submit } from "./setup.js"

describe("Ujian take-exam route", () => {
  it("names the exam by subject and grade, enrolls the student and submits", async () => {
    const { expectSubmitted, sent } = await open()
    await screen.findByRole("heading", { name: "IPAS · Kelas 5" })
    expect(screen.queryByText(/formatif/)).toBeNull()
    fill(/nama/i, "Budi")
    await click(/^mulai$/i)
    await pick(2)
    expect(sent(START)).toEqual([{ studentName: "Budi" }])
    expect(storedToken()).toBe("tok-1")
    await waitFor(() => expect(sent(SAVE)).toEqual([{ token: "tok-1", answers: { "q-1": one("c") } }]), {
      timeout: 4000
    })
    await submit()
    await expectSubmitted({ "q-1": one("c") })
  })

  it("loads the questions once a scheduled session opens", async () => {
    const opensAt = inMs(500)
    const { sent } = await open({ [GET]: sequence(detail({ opensAt, questions: [] }), detail({ opensAt })) })
    await screen.findByRole("heading", { name: /belum dibuka/i })
    expect(screen.queryByRole("button", { name: /^mulai$/i })).toBeNull()
    await screen.findByText(/1 soal/, {}, { timeout: 3000 })
    expect(sent(GET)).toHaveLength(2)
  })

  it.each([
    [detail({ status: "closed", opensAt: inMs(-3 * HOUR), closesAt: inMs(-HOUR) }), /berakhir/i],
    [apiError(404), /tidak ditemukan/i]
  ])("shows a notice for an unavailable session (%#)", async (reply, heading) => {
    await open({ [GET]: reply })
    await screen.findByRole("heading", { name: heading })
  })

  it("resumes after reload with saved answers and the server deadline", async () => {
    const { sent } = await resume({ [START]: attempt({ answers: { "q-1": one("b") } }) })
    expect((await pick())[1]).toBeChecked()
    expect(sent(START)).toEqual([{ token: "tok-1" }])
    expect(screen.queryByLabelText(/nama/i)).toBeNull()
    await screen.findByText(/^(10:00|09:59)$/)
  })

  it("shows the submitted state when a reloaded attempt was already submitted", async () => {
    await resume({ [START]: attempt({ submittedAt: inMs(-1000) }) })
    await screen.findByRole("heading", { name: /jawaban terkumpul/i })
  })

  it("keeps the stored attempt and offers a retry when resuming fails", async () => {
    const { sent } = await resume({ [START]: sequence(offline, attempt()) })
    await screen.findByRole("button", { name: /coba lagi/i })
    expect(screen.queryByLabelText(/nama/i)).toBeNull()
    expect(storedToken()).toBe("tok-1")
    await click(/coba lagi/i)
    expect(await pick()).toHaveLength(4)
    expect(sent(START).at(-1)).toEqual({ token: "tok-1" })
  })

  it("forgets a stored attempt the server no longer knows", async () => {
    await resume({ [START]: apiError(404) })
    await screen.findByLabelText(/nama/i)
    expect(storedToken()).toBeNull()
  })
})
