import { Either } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeExam } from "../../../test/fixtures/exam"
import { clearSessionCache } from "../cache"
import { apiFetchEither, downloadExport, prefetchApi } from "../core"
import { curriculumApi } from "../curriculum"
import { examsApi } from "../exams"
import { meApi } from "../me"

const CATALOG = [{
  key: "matematika",
  label: "Matematika",
  family: "matematika",
  optional: false,
  grades: [{ grade: 5, phase: "C", availability: "ready" }]
}]
const TIPS = {
  subject: "matematika",
  grade: 5,
  phase: "C",
  subjectLabel: "Matematika",
  title: "Capaian",
  intro: "Intro",
  elements: [{ label: "Bilangan.", description: "Pecahan." }],
  footer: "Footer",
  source: "corpus"
}
const PROFILE = {
  id: "user-1",
  email: "guru@example.com",
  name: "Guru",
  username: "guru",
  image: null,
  school: null,
  gradesTaught: [5],
  subjectsTaught: ["matematika"],
  profileCompleted: true,
  locale: "id-ID",
  timezone: "Asia/Jakarta"
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function respond(url: string): Response {
  if (url.includes("/curriculum/catalog")) return json(CATALOG)
  if (url.includes("/curriculum/tips")) return json(TIPS)
  if (url.endsWith("/me")) return json(PROFILE)
  return json([makeExam()])
}

const mockFetch = vi.fn(async (url: string) => respond(url))
const calls = (part: string) => mockFetch.mock.calls.filter(([url]) => url.includes(part)).length

beforeEach(() => {
  clearSessionCache()
  mockFetch.mockReset()
  mockFetch.mockImplementation(async (url: string) => respond(url))
  vi.stubGlobal("fetch", mockFetch)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("curriculum cache", () => {
  it("fetches the catalog once per session", async () => {
    const [first] = await Promise.all([curriculumApi.catalog(), curriculumApi.catalog()])
    const again = await curriculumApi.catalog()
    expect(Either.isRight(first)).toBe(true)
    expect(again).toEqual(first)
    expect(calls("/curriculum/catalog")).toBe(1)
  })

  it("caches tips per subject and grade", async () => {
    expect(Either.isRight(await curriculumApi.tips({ subject: "matematika", grade: 5 }))).toBe(true)
    await curriculumApi.tips({ subject: "matematika", grade: 5 })
    await curriculumApi.tips({ subject: "matematika", grade: 6 })
    expect(calls("/curriculum/tips")).toBe(2)
  })

  it("retries after a failed response", async () => {
    mockFetch.mockResolvedValueOnce(json({ error: "down" }, 500))
    expect(Either.isLeft(await curriculumApi.catalog())).toBe(true)
    expect(Either.isRight(await curriculumApi.catalog())).toBe(true)
    expect(calls("/curriculum/catalog")).toBe(2)
  })

  it("drops cached data on a 401", async () => {
    await curriculumApi.catalog()
    mockFetch.mockResolvedValueOnce(json({}, 401))
    await apiFetchEither("/exams")
    await curriculumApi.catalog()
    mockFetch.mockResolvedValueOnce(json({}, 401))
    await expect(downloadExport("/exams/1/export", "a.pdf")).rejects.toBeDefined()
    await curriculumApi.catalog()
    expect(calls("/curriculum/catalog")).toBe(3)
  })

  it("drops cached data after the profile is updated", async () => {
    await curriculumApi.catalog()
    await meApi.update({ school: "SD 1" })
    await curriculumApi.catalog()
    expect(calls("/curriculum/catalog")).toBe(2)
  })
})

describe("prefetchApi", () => {
  it("hands the prefetched exam list to the next caller only", async () => {
    prefetchApi("/exams")
    expect(calls("/exams")).toBe(1)
    expect(Either.isRight(await examsApi.list())).toBe(true)
    expect(calls("/exams")).toBe(1)
    await examsApi.list()
    expect(calls("/exams")).toBe(2)
  })

  it("refetches when the prefetched list failed", async () => {
    mockFetch.mockImplementation(async (url: string) => url.endsWith("/exams") ? json({}, 500) : respond(url))
    prefetchApi("/exams")
    mockFetch.mockImplementation(async (url: string) => respond(url))
    expect(Either.isRight(await examsApi.list())).toBe(true)
    expect(calls("/exams")).toBe(2)
  })

  it("ignores a stale prefetch", async () => {
    vi.useFakeTimers()
    prefetchApi("/exams")
    vi.advanceTimersByTime(60_000)
    await examsApi.list()
    expect(calls("/exams")).toBe(2)
  })

  it("ignores a prefetch made before a write", async () => {
    prefetchApi("/exams")
    await examsApi.remove("exam-1")
    await examsApi.list()
    expect(mockFetch.mock.calls.filter(([url]) => url === "/api/exams")).toHaveLength(2)
  })

  it("decodes an exam list without discussionMd", async () => {
    mockFetch.mockResolvedValueOnce(json([{ ...makeExam(), discussionMd: undefined }]))
    expect(Either.isRight(await examsApi.list())).toBe(true)
  })
})
