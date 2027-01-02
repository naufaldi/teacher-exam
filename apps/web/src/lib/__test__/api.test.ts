import { brandQuestionId } from "@teacher-exam/shared"
import { Either } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { bankPage, makeBankSheet, makeCatalogItem, NOW, TIPS } from "../../routes/__test__/pages-fixtures.js"
import { makeClass, makeExam, makeExamWithQuestions, makeMcqSingle, makeProfile } from "../../test/fixtures/exam.js"
import type { ApiClientFailure } from "../api-errors.js"
import {
  api,
  ApiError,
  apiFetch,
  apiFetchEither,
  RateLimitedError,
  setUnauthorizedHandler,
  unwrapApiEither
} from "../api.js"
import { clearSessionCache } from "../api/cache.js"
import { downloadExport, prefetchApi } from "../api/core.js"
import { questionComposeApi } from "../api/question-compose.js"
import { clientErrorPayload } from "../client-log.js"

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(Response.json(body, { status }))
const status = (code: number, headers: Record<string, string> = {}, statusText = "") =>
  fetchMock.mockResolvedValueOnce(new Response(code === 204 ? null : "oops", { status: code, headers, statusText }))
const offline = () => fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
const lastCall = () => fetchMock.mock.calls.at(-1)!
const callsTo = (part: string) => fetchMock.mock.calls.filter(([url]) => url.includes(part)).length
const failure = async (result: Promise<Either.Either<unknown, ApiClientFailure>>) =>
  Either.getOrThrow(Either.flip(await result))

const exam = makeExam({ id: "e1" })
const sheet = makeExamWithQuestions("e1", { questionCount: 2 })
const question = makeMcqSingle(1)

const info = vi.fn()

beforeEach(() => {
  clearSessionCache()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  vi.spyOn(console, "info").mockImplementation((...args) => info(...args))
})

afterEach(() => {
  setUnauthorizedHandler(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("core client", () => {
  it("sends credentials and reads JSON and empty successes", async () => {
    reply({ id: 1 })
    expect(await apiFetch("/exams")).toEqual({ id: 1 })
    expect(lastCall()).toEqual(["/api/exams", {
      credentials: "include",
      headers: { "Content-Type": "application/json" }
    }])
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/^\[dev\] \{"scope":"api.fetch","path":"\/exams"/))
    status(204)
    expect(await apiFetchEither("/exams/e1", { method: "DELETE" })).toEqual(Either.right(undefined))
  })

  const transports = [
    ["apiFetchEither", () => failure(apiFetchEither("/x"))],
    ["downloadExport", () => downloadExport("/x", "a.pdf").catch((err: ApiClientFailure) => err as ApiClientFailure)]
  ] as const

  describe.each(transports)("%s failures", (_, fail) => {
    it.each([
      [{ error: "Umum", message: "Rinci", code: "X" }, { message: "Rinci", code: "X" }],
      [{ error: "Umum" }, { message: "Umum", code: "UNKNOWN" }]
    ])("maps error body %o", async (body, expected) => {
      reply(body, 502)
      expect(await fail()).toMatchObject({ _tag: "ApiClientError", status: 502, ...expected })
    })

    it("maps unreadable bodies, rate limits and network errors", async () => {
      status(502, {}, "Bad Gateway")
      expect(await fail()).toMatchObject({ message: "Bad Gateway", code: "UNKNOWN", status: 502 })
      for (const [header, retryAfterSec] of [["30", 30], ["soon", 60], ["", 60]] as const) {
        status(429, { "Retry-After": header })
        expect(await fail()).toMatchObject({ _tag: "RateLimitedClientError", retryAfterSec })
      }
      offline()
      expect(await fail()).toMatchObject({ _tag: "NetworkClientError", message: "Failed to fetch" })
    })

    it("drops cached data and notifies the handler on 401", async () => {
      const handler = vi.fn()
      setUnauthorizedHandler(handler)
      reply([])
      await api.curriculum.catalog()
      status(401)
      expect(await fail()).toMatchObject({ _tag: "UnauthorizedClientError" })
      expect(handler).toHaveBeenCalledTimes(1)
      reply([])
      await api.curriculum.catalog()
      expect(callsTo("/curriculum/catalog")).toBe(2)
    })
  })

  it("throws legacy errors from apiFetch and unwrapApiEither", async () => {
    const details = { field: "title" }
    reply({ message: "Oops", code: "ERR", details }, 422)
    const error = await apiFetch("/x").catch((err: unknown) => err)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ name: "ApiError", message: "Oops", code: "ERR", status: 422, details })

    status(429, { "Retry-After": "30" })
    const limited = await apiFetch("/x").catch((err: unknown) => err)
    expect(limited).toBeInstanceOf(RateLimitedError)
    expect(limited).toMatchObject({ retryAfterSec: 30, message: "Terlalu banyak permintaan. Coba lagi sebentar." })

    status(401)
    await expect(apiFetch("/x")).rejects.toMatchObject({ name: "UnauthorizedError" })
    offline()
    await expect(apiFetch("/x")).rejects.toThrow("Failed to fetch")

    reply({ invalid: true })
    const invalid = await api.bank.getSheet("e1")
    expect(invalid).toMatchObject({ left: { _tag: "DecodeClientError", message: "Invalid response from server" } })
    expect(() => unwrapApiEither(invalid)).toThrow(expect.objectContaining({ code: "DECODE_ERROR", status: 0 }))
  })

  it("builds a log payload per failure", async () => {
    status(401)
    expect(clientErrorPayload(await failure(apiFetchEither("/x")))).toEqual({
      tag: "UnauthorizedClientError",
      message: ""
    })
    status(429)
    expect(clientErrorPayload(await failure(apiFetchEither("/x")))).toEqual({
      tag: "RateLimitedClientError",
      retryAfterSec: 60,
      message: ""
    })
    reply({ message: "boom", code: "X" }, 500)
    expect(clientErrorPayload(await failure(apiFetchEither("/x")))).toStrictEqual({
      tag: "ApiClientError",
      code: "X",
      status: 500,
      message: "boom",
      details: undefined
    })
    reply({})
    expect(clientErrorPayload(await failure(api.exams.list()))).toEqual({
      tag: "DecodeClientError",
      message: "Invalid response from server"
    })
  })

  it.each([
    [() => api.exams.export("e1", "pdf", "soal"), "/api/exams/e1/export?format=pdf&variant=soal", "a.pdf", "a.pdf"],
    [
      () => api.publicExams.export("s", "docx", "soal"),
      "/api/public/exams/s/export?format=docx&variant=soal",
      "",
      "ujian.docx"
    ]
  ])("downloads an export (%#)", async (run, url, served, saved) => {
    URL.createObjectURL = vi.fn(() => "blob:x")
    URL.revokeObjectURL = vi.fn()
    const names: Array<string> = []
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function(this: HTMLAnchorElement) {
      names.push(this.download)
    })
    status(200, served ? { "content-disposition": `attachment; filename="${served}"` } : {})
    await run()
    expect(lastCall()).toEqual([url, { credentials: "include" }])
    expect(names).toEqual([saved])
  })
})

describe("endpoint wrappers", () => {
  const students = [{ id: "s1", classId: "cls-1", name: "Ani", identifier: null, createdAt: NOW }]
  const pdf = { id: "p1", status: "uploaded", filename: "materi.pdf", createdAt: NOW }
  const invalidQuestions = [{ id: "q-9", number: 9, reason: "Kunci tidak valid" }]
  const ids = [brandQuestionId("q-2"), brandQuestionId("q-1")]
  const body = { _tag: "mcq_single", text: "Soal", options: question.options, correct: "a" } as const
  const klass = { name: "5A", schoolName: "SD 1", academicYear: "2026/2027", defaultExamType: "formatif" } as const
  const answers = { token: "tok", answers: {} }

  type Row = [string, () => Promise<Either.Either<unknown, ApiClientFailure>>, unknown, unknown?]
  const rows: Array<Row> = [
    ["GET /exams", () => api.exams.list(), [{ ...exam, discussionMd: undefined }]],
    ["GET /exams/e1", () => api.exams.get("e1"), sheet],
    ["GET /exams/e1?includeInvalid=true", () => api.exams.getForCorrection("e1"), { ...sheet, invalidQuestions }],
    ["PATCH /exams/e1?excludeQuestions=true", () => api.exams.patch("e1", { title: "B" }), exam, { title: "B" }],
    ["DELETE /exams/e1", () => api.exams.remove("e1"), undefined],
    ["POST /exams/e1/duplicate", () => api.exams.duplicate("e1"), exam],
    ["POST /exams/e1/finalize", () => api.exams.finalize("e1"), sheet],
    ["POST /exams/e1/validate-curriculum", () => api.exams.validateCurriculum("e1"), sheet],
    ["POST /exams/e1/share", () => api.exams.share("e1"), { slug: "s", publicUrlPath: "/share/s", publishedAt: NOW }],
    ["POST /exams/e1/unshare", () => api.exams.unshare("e1"), undefined],
    ["PUT /exams/e1/discussion", () => api.exams.saveDiscussion("e1", "Isi"), sheet, { discussionMd: "Isi" }],
    ["GET /public/exams/s", () => api.publicExams.get("s"), { ...sheet, status: "final", publishedAt: NOW }],
    ["PATCH /questions/q", () => api.questions.patch("q", { status: "accepted" }), question, { status: "accepted" }],
    ["POST /questions/q/regenerate", () => api.questions.regenerate("q"), question, {}],
    ["POST /questions/q/regenerate", () => api.questions.regenerate("q", { hint: "h" }), question, { hint: "h" }],
    ["POST /questions/q/undo-regenerate", () => api.questions.undoRegenerate("q"), question],
    ["DELETE /questions/q/image", () => api.questions.removeImage("q"), question],
    ["POST /exams/e1/questions", () => questionComposeApi.add("e1", body), sheet, body],
    ["DELETE /questions/q", () => questionComposeApi.remove("q"), sheet],
    ["PUT /exams/e1/questions/order", () => questionComposeApi.reorder("e1", ids), sheet, { questionIds: ids }],
    ["GET /curriculum/catalog", () => api.curriculum.catalog(), [makeCatalogItem("matematika")]],
    [
      "GET /bank/sheets?subject=ipas&grade=6&page=2",
      () => api.bank.browseSheets({ subject: "ipas", grade: 6, page: 2 }),
      bankPage()
    ],
    ["GET /bank/sheets/public", () => api.bank.browsePublicSheets(), bankPage()],
    ["GET /bank/sheets/e1", () => api.bank.getSheet("e1"), makeBankSheet()],
    ["PATCH /bank/sheets/e1", () => api.bank.updateSheet("e1", { isPublic: false }), makeBankSheet(), {
      isPublic: false
    }],
    ["POST /bank/use-sheet", () => api.bank.useSheet({ sourceExamId: exam.id }), { examId: "e2" }, {
      sourceExamId: "e1"
    }],
    ["GET /classes?withStudents=true", () => api.classes.list(true), [{ ...makeClass(), students }]],
    ["POST /classes", () => api.classes.create(klass), makeClass(), klass],
    ["PATCH /classes/c", () => api.classes.update("c", klass), makeClass(), klass],
    ["DELETE /classes/c", () => api.classes.remove("c"), undefined],
    ["GET /classes/c/students", () => api.classes.students.list("c"), students],
    ["POST /classes/c/students", () => api.classes.students.bulkCreate("c", { students: [] }), students, {
      students: []
    }],
    [
      "PUT /sessions/S1/answers",
      () => api.sessions.public.saveAnswers("S1", answers),
      { ok: true, savedAt: NOW },
      answers
    ],
    ["GET /pdf-uploads/p1", () => api.pdfUploads.get("p1"), { ...pdf, status: "ready", pageCount: 134, readyAt: NOW }],
    ["GET /me", () => api.me.get(), makeProfile()],
    ["GET /templates", () => api.templates.list(), []],
    ["DELETE /templates/t", () => api.templates.remove("t"), undefined]
  ]

  it.each(rows)("%s", async (request, run, response, sent) => {
    if (response === undefined) status(204)
    else reply(response)
    const result = unwrapApiEither(await run())
    const [url, init] = lastCall()
    expect(`${init?.method ?? "GET"} ${url.replace("/api", "")}`).toBe(request)
    expect(init?.credentials).toBe("include")
    expect(init?.body).toBe(sent === undefined ? undefined : JSON.stringify(sent))
    if (Array.isArray(response)) expect(result).toHaveLength(response.length)
  })

  it("keeps decoded extras for correction and class rosters", async () => {
    reply(sheet)
    expect(unwrapApiEither(await api.exams.get("e1")).questions).toHaveLength(2)
    reply({ ...sheet, invalidQuestions })
    expect(unwrapApiEither(await api.exams.getForCorrection("e1")).invalidQuestions).toEqual(invalidQuestions)
    reply([{ ...makeClass(), students }])
    expect(unwrapApiEither(await api.classes.list(true))[0]).toMatchObject({ students })
  })

  it("uploads a PDF as form data", async () => {
    const file = new File(["hello"], "materi.pdf", { type: "application/pdf" })
    reply(pdf)
    expect(unwrapApiEither(await api.pdfUploads.create(file))).toEqual(pdf)
    const [url, init] = lastCall()
    expect(url).toBe("/api/pdf-uploads")
    expect(init).toMatchObject({ method: "POST", credentials: "include", headers: {} })
    expect((init?.body as FormData).get("file")).toBe(file)
  })

  it("tells synchronous and queued generation apart", async () => {
    const input = {
      subject: "matematika",
      grade: 5,
      difficulty: "sedang",
      topics: ["Pecahan"],
      reviewMode: "fast"
    } as const
    reply(sheet)
    expect(unwrapApiEither(await api.ai.generate(input))).toEqual({ kind: "sync", exam: sheet })
    expect(lastCall()).toMatchObject(["/api/ai/generate", { method: "POST", body: JSON.stringify(input) }])
    reply({ examId: "e1", jobId: "j1" })
    expect(unwrapApiEither(await api.ai.generate(input))).toEqual({ kind: "async", examId: "e1", jobId: "j1" })
    reply({ invalid: true })
    expect(await failure(api.ai.generate(input))).toMatchObject({ _tag: "DecodeClientError" })
    reply({ examId: "e1", jobId: 1 })
    expect(await failure(api.ai.generate(input))).toMatchObject({ _tag: "DecodeClientError" })
    status(429)
    expect(await failure(api.ai.generate(input))).toMatchObject({ _tag: "RateLimitedClientError" })
  })
})

describe("pembahasan stream", () => {
  const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
  const stream = (body: string) => fetchMock.mockResolvedValueOnce(new Response(body))

  it("forwards chunks and the finished exam", async () => {
    stream(event("chunk", { text: "Halo " }) + event("chunk", { text: "guru" }) + event("done", sheet))
    const [onChunk, onDone, onError] = [vi.fn(), vi.fn(), vi.fn()]
    const result = await api.exams.streamDiscussion("e1", onDone, onError, { onChunk, replace: true })
    expect(Either.isRight(result)).toBe(true)
    expect(lastCall()[0]).toBe("/api/exams/e1/discussion?replace=true")
    expect(onChunk.mock.calls).toEqual([["Halo "], ["guru"]])
    expect(onDone).toHaveBeenCalledWith(sheet)
    expect(onError).not.toHaveBeenCalled()
  })

  const interrupted = "Pembahasan tidak selesai diterima. Coba lagi."
  it.each([
    [() => stream("{}"), interrupted],
    [() => stream(event("chunk", { text: "Hal" })), interrupted],
    [() => stream(event("done", { error: "x" })), interrupted],
    [() => stream(event("error", { message: "AI sibuk" })), "AI sibuk"],
    [() => reply({ error: "Terlalu banyak permintaan." }, 429), "Terlalu banyak permintaan."],
    [offline, "Failed to fetch"]
  ])("reports a failed stream once (%#)", async (arrange, message) => {
    arrange()
    const onError = vi.fn()
    expect(Either.isLeft(await api.exams.streamDiscussion("e1", vi.fn(), onError))).toBe(true)
    expect(onError.mock.calls).toEqual([[message]])
  })
})

describe("request cache", () => {
  beforeEach(() => {
    fetchMock.mockImplementation(async (url) =>
      Response.json(url.includes("/tips") ? TIPS : url.endsWith("/me") ? makeProfile() : [])
    )
  })

  it("caches curriculum per key, skips failures and resets after a profile update", async () => {
    reply({ error: "down" }, 500)
    expect(Either.isLeft(await api.curriculum.catalog())).toBe(true)
    const [first] = await Promise.all([api.curriculum.catalog(), api.curriculum.catalog()])
    expect(await api.curriculum.catalog()).toEqual(first)
    expect(callsTo("/catalog")).toBe(2)
    await api.me.update({ school: "SD 1" })
    await api.curriculum.catalog()
    expect(callsTo("/catalog")).toBe(3)

    for (const grade of [5, 5, 6] as const) await api.curriculum.tips({ subject: "matematika", grade })
    expect(callsTo("/tips")).toBe(2)
  })

  it("hands a prefetch to the next caller only", async () => {
    prefetchApi("/exams")
    expect(callsTo("/exams")).toBe(1)
    await api.exams.list()
    expect(callsTo("/exams")).toBe(1)
    await api.exams.list()
    expect(callsTo("/exams")).toBe(2)

    status(429)
    prefetchApi("/exams")
    expect(Either.isLeft(await api.exams.list())).toBe(true)
    expect(callsTo("/exams")).toBe(3)
  })

  it("ignores a stale prefetch and one made before a write", async () => {
    vi.useFakeTimers()
    prefetchApi("/exams")
    vi.advanceTimersByTime(60_000)
    await api.exams.list()
    prefetchApi("/exams")
    await api.exams.remove("e1")
    await api.exams.list()
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/exams")).toHaveLength(4)
  })
})
