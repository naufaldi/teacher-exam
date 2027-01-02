import { act, fireEvent, screen, within } from "@testing-library/react"
import { beforeEach, vi } from "vitest"
import { type ApiCall, type FakeApi, fill, renderRoute } from "../../../__test__/render-route.js"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { Route } from "../../_auth.generate.js"

export const CATALOG = "GET /api/curriculum/catalog"
export const TOPICS = "GET /api/curriculum/bab-topics"
export const GENERATE = "POST /api/ai/generate"
export const STREAM = "GET /api/exams/exam-1/generate-stream"
export const UPLOAD = "POST /api/pdf-uploads"
export const LIBRARY = "GET /api/pdf-uploads"
export const pdfRoute = (id = "pdf-1") => `GET /api/pdf-uploads/${id}`
export const SAVED = "GET /api/exams/old/generate-config"
export const FROM_SAVED = "?from=old"
export const NOW = "2026-12-28T03:00:00.000Z"
export const TOPIC = "Bab 1: Tumbuhan"
export const TOPIC_2 = "Bab 2: Wujud Zat"

const AVAILABILITY: Record<string, string> = { r: "ready", s: "stubbed", m: "missing", d: "disabled" }

/** Catalog entry whose availability per grade 1–6 is one letter each: r(eady), s(tubbed), m(issing), d(isabled). */
export const subject = (key: string, grades = "rrrrrr", optional = false) => ({
  key,
  label: key,
  family: "umum",
  optional,
  grades: [...grades].map((code, i) => ({
    grade: i + 1,
    phase: "AABBCC"[i],
    availability: AVAILABILITY[code]
  }))
})

export const topics = (...labels: Array<string>) => labels.map((label, i) => ({ bab: i + 1, title: label, label }))

export const pdf = (id = "pdf-1", overrides: Record<string, unknown> = {}) => ({
  id,
  status: "ready",
  filename: `${id}.pdf`,
  fileSize: 1000,
  createdAt: NOW,
  ...overrides
})

export const generated = makeExamWithQuestions("exam-1", { questionCount: 1 })
export const rateLimited = (seconds: number) =>
  new Response(null, { status: 429, headers: { "Retry-After": String(seconds) } })

export const CONFIG = {
  sourceMode: "default",
  subject: "ipas",
  grade: 4,
  difficulty: "sulit",
  topics: [TOPIC],
  reviewMode: "slow",
  examType: "sts",
  totalSoal: 12,
  composition: { mcqSingle: 8, mcqMulti: 3, trueFalse: 1 },
  classContext: "Banyakkan soal eksperimen"
}
export const PDF_CONFIG = {
  ...CONFIG,
  subject: undefined,
  sourceMode: "pdf_guru",
  subjectLabel: "Seni Budaya",
  topics: ["Alat musik tradisional"],
  freeTopic: "Alat musik tradisional",
  pdfUploadId: "pdf-1"
}
export const saved = (config: Record<string, unknown> = CONFIG) => ({ ...config, title: "UTS Lama" })

const realTick = globalThis.setImmediate

/** Lets pending replies land and advances the fake clock by `ms`. */
export const flush = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
    await new Promise((resolve) => realTick(resolve))
    await vi.advanceTimersByTimeAsync(0)
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] })
})

/** Opens Generate with a ready catalog, two topics and one library PDF. */
export async function openGenerate(
  api: FakeApi = {},
  { search = "", user }: { search?: string; user?: Record<string, unknown> } = {}
) {
  const view = await renderRoute(Route, `/generate${search}`, {
    [CATALOG]: [subject("bahasa_indonesia"), subject("ipas"), subject("matematika", "ssssss")],
    [TOPICS]: topics(TOPIC, TOPIC_2),
    [GENERATE]: generated,
    [LIBRARY]: { items: [pdf()] },
    [UPLOAD]: pdf(),
    [pdfRoute()]: pdf(),
    [SAVED]: saved(),
    ...api
  }, { context: { user } })
  await flush()
  return { ...view, location: () => view.router.state.location }
}

export type GenerateView = Awaited<ReturnType<typeof openGenerate>>

export const teacher = (grade = 5, subjectKey = "bahasa_indonesia") => ({
  user: { id: "guru-1", gradesTaught: [grade], subjectsTaught: [subjectKey] }
})

export const press = async (target: string | RegExp | HTMLElement) => {
  fireEvent.click(target instanceof HTMLElement ? target : screen.getByText(target))
  await flush()
}

export const generateButton = () => screen.getByText(/^Buat \d+ Soal$/) as HTMLButtonElement
export const sidebar = () => screen.getByTestId("generate-sidebar-summary")
export const dialog = () => document.querySelector<HTMLElement>("[role=dialog]")!
export const topicPicker = () => screen.getByLabelText("Pilih topik")

/** Opens a select and returns its listbox. */
export function openSelect(label: string) {
  fireEvent.click(screen.getByLabelText(label))
  return document.querySelector<HTMLElement>("[role=listbox]")!
}

export const pick = (label: string, option: string) => press(within(openSelect(label)).getByText(option))

export const pickTopic = (topic = TOPIC) => pick("Pilih topik", topic)

/** Submits the form and returns the request body. */
export async function generate({ sent }: GenerateView) {
  await press(generateButton())
  return sent(GENERATE).at(-1)
}

export const attachPdf = (name = "baru.pdf") =>
  fireEvent.change(screen.getByLabelText("Pilih file PDF"), {
    target: { files: [new File(["%PDF-1.4"], name, { type: "application/pdf" })] }
  })

export function fillPdfForm(subjectLabel = "PJOK", topic = "Gerak dasar permainan bola") {
  fireEvent.click(screen.getByText("PDF saya saja"))
  fill("Mata Pelajaran", subjectLabel)
  fill("Topik bebas", topic)
}

export const topicQuery = ({ query }: ApiCall) => `${query.get("subject")}-${query.get("grade")}`
