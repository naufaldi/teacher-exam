import { SubmitSessionInputSchema } from "@teacher-exam/shared"
import { fireEvent, screen } from "@testing-library/react"
import { Schema } from "effect"
import { expect } from "vitest"
import { click, type FakeApi, renderRoute } from "../../../__test__/render-route.js"
import { Route } from "../../ujian.$code.js"

export const GET = "GET /api/sessions/ABC123"
export const START = "POST /api/sessions/ABC123/start"
export const SAVE = "PUT /api/sessions/ABC123/answers"
export const SUBMIT = "POST /api/sessions/ABC123/submit"

export const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()
export const HOUR = 3_600_000

export const SINGLE = {
  id: "q-1",
  number: 1,
  _tag: "mcq_single",
  text: "Berapa 2 + 2?",
  options: { a: "3", b: "4", c: "5", d: "6" }
}
export const MULTI = {
  id: "q-2",
  number: 2,
  _tag: "mcq_multi",
  text: "Pilih bilangan genap",
  options: { a: "2", b: "3", c: "4", d: "5" }
}
export const TRUE_FALSE = {
  id: "q-3",
  number: 3,
  _tag: "true_false",
  text: "Tentukan benar atau salah",
  statements: [{ text: "Air membeku di 0 C" }, { text: "Air mendidih di 50 C" }, { text: "Bumi bulat" }]
}

export const one = (answer: string) => ({ _tag: "mcq_single", answer })
export const many = (...answers: Array<string>) => ({ _tag: "mcq_multi", answers })
export const marks = (...answers: Array<boolean | null>) => ({ _tag: "true_false", answers })

export const detail = (overrides: Record<string, unknown> = {}) => ({
  sessionCode: "ABC123",
  title: "Bahasa Indonesia / Kelas 5 / formatif",
  subject: "IPAS",
  grade: 5,
  durationMinutes: 60,
  opensAt: inMs(-HOUR),
  closesAt: inMs(HOUR),
  status: "open",
  questions: [SINGLE],
  ...overrides
})

export const attempt = (overrides: Record<string, unknown> = {}) => ({
  id: "ss-1",
  sessionId: "ses-1",
  studentId: null,
  studentName: "Budi",
  identifier: null,
  token: "tok-1",
  joinedAt: inMs(-HOUR),
  submittedAt: null,
  deadlineAt: inMs(600_000),
  serverNow: inMs(0),
  answers: {},
  ...overrides
})

export const storedToken = () => window.localStorage.getItem("ujian:ABC123")

/** Opens the student page; replies default to an open one-question session. */
export async function open(api: FakeApi = {}) {
  const view = await renderRoute(Route, "/ujian/ABC123", {
    [GET]: detail(),
    [START]: attempt(),
    [SAVE]: { ok: true, savedAt: inMs(0) },
    [SUBMIT]: { ok: true },
    ...api
  }, { path: "/ujian/$code" })
  const expectSubmitted = async (answers: Record<string, unknown>, times = 1) => {
    await screen.findByRole("heading", { name: /jawaban terkumpul/i })
    const sent = view.sent(SUBMIT)
    expect(sent).toEqual(Array.from({ length: times }, () => ({ token: "tok-1", answers })))
    for (const body of sent) Schema.decodeUnknownSync(SubmitSessionInputSchema)(body)
  }
  return { ...view, expectSubmitted }
}

/** Reopens the student page with a stored attempt token. */
export function resume(api: FakeApi = {}) {
  window.localStorage.setItem("ujian:ABC123", "tok-1")
  return open(api)
}

/** Clicks the choices at these indexes on the current question. */
export async function pick(...indexes: Array<number>) {
  const inputs = await screen.findAllByLabelText(/./, { selector: "input[type=radio], input[type=checkbox]" })
  for (const i of indexes) fireEvent.click(inputs[i]!)
  return inputs
}

export const next = () => click(/berikutnya/i)
export const submit = () => click(/kumpulkan/i)
