import type * as TanStackRouter from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { Either } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { RateLimitedClientError } from "../../lib/api-errors.js"
import {
  mockApiFailOnce,
  mockApiResolvedValue,
  mockApiResolvedValueOnce,
  pendingApiOk
} from "../../lib/api-test-utils.js"
import type * as ApiModule from "../../lib/api.js"
import { api, ApiError } from "../../lib/api.js"
import { makeExamWithQuestions } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.generate.js"

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const orig = await importOriginal<typeof TanStackRouter>()
  return {
    ...orig,
    createFileRoute: () => (opts: { component: React.ComponentType }) => ({
      options: opts,
      useSearch: () => ({ simulate: undefined }),
      useRouteContext: () => ({})
    }),
    useNavigate: () => vi.fn(async () => undefined),
    useLocation: () => ({
      state: {
        templateApply: {
          subject: "bahasa_indonesia",
          grade: 5,
          difficulty: "campuran",
          reviewMode: "fast",
          topics: []
        }
      }
    })
  }
})

vi.mock("../../lib/api.js", async (importOriginal) => {
  const orig = await importOriginal<typeof ApiModule>()
  return {
    ...orig,
    api: {
      ...orig.api,
      ai: { generate: vi.fn() },
      exams: { pollGenerateStream: vi.fn() },
      curriculum: { catalog: vi.fn(), babTopics: vi.fn() },
      pdfUploads: { create: vi.fn(), get: vi.fn(), list: vi.fn(), remove: vi.fn() }
    }
  }
})

const mockApi = api as unknown as {
  ai: { generate: ReturnType<typeof vi.fn> }
  curriculum: { catalog: ReturnType<typeof vi.fn>; babTopics: ReturnType<typeof vi.fn> }
  pdfUploads: Record<"create" | "get" | "list" | "remove", ReturnType<typeof vi.fn>>
}

const CREATED_AT = "2026-12-28T03:00:00.000Z"

function summary(id: string) {
  return { id, status: "ready", filename: `${id}.pdf`, fileSize: 1000, createdAt: CREATED_AT, readyAt: CREATED_AT }
}

function detail(id: string, pageCount: number, pagesWithoutText?: ReadonlyArray<number>) {
  return {
    id,
    status: "ready",
    filename: `${id}.pdf`,
    pageCount,
    createdAt: CREATED_AT,
    readyAt: CREATED_AT,
    ...(pagesWithoutText !== undefined ? { pagesWithoutText } : {})
  }
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function openPdfForm() {
  const GeneratePage = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  render(<GeneratePage />)
  await flush()
  fireEvent.click(screen.getByRole("radio", { name: "PDF saya saja" }))
  fireEvent.change(screen.getByPlaceholderText(/Seni Budaya/i), { target: { value: "IPAS" } })
  fireEvent.change(screen.getByLabelText(/Topik bebas/i), { target: { value: "Ekosistem dan rantai makanan" } })
}

async function uploadAndGenerate(createdStatus: "processing" | "ready" = "processing") {
  await openPdfForm()
  fireEvent.change(screen.getByLabelText("Pilih file PDF"), {
    target: { files: [new File(["%PDF-1.4"], "baru.pdf", { type: "application/pdf" })] }
  })
  mockApiResolvedValueOnce(mockApi.pdfUploads.create, {
    id: "baru",
    status: createdStatus,
    filename: "baru.pdf",
    createdAt: CREATED_AT
  })
  clickGenerate()
  await flush(2_000)
}

async function openLibrary(...ids: ReadonlyArray<string>) {
  mockApiResolvedValue(mockApi.pdfUploads.list, { items: ids.map((id) => summary(id)) })
  await openPdfForm()
  fireEvent.click(screen.getByRole("button", { name: /Dari perpustakaan/i }))
  await flush()
}

function clickGenerate() {
  fireEvent.click(screen.getByRole("button", { name: /buat \d+ soal/i }))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  mockApi.curriculum.catalog.mockReturnValue(new Promise(() => {}))
  mockApi.curriculum.babTopics.mockReturnValue(new Promise(() => {}))
  mockApiResolvedValue(mockApi.ai.generate, { kind: "sync", exam: makeExamWithQuestions("exam-1") })
})

afterEach(() => {
  vi.useRealTimers()
})

it("caps the configuration progress at 5/5 once a PDF is chosen", async () => {
  mockApiResolvedValue(mockApi.pdfUploads.get, detail("baru", 2))
  await uploadAndGenerate("ready")
  expect(screen.getByTestId("generate-sidebar-summary")).toHaveTextContent("5/5")
})

describe("pending PDFs sharing the upload quota", () => {
  it.each([5, 25, 55])("generates once when ready after %i seconds within nine reads", async (seconds) => {
    const start = Date.now()
    mockApi.pdfUploads.get.mockImplementation(async () =>
      Either.right(
        Date.now() - start >= seconds * 1000 ? detail("baru", 2) : { status: "processing" }
      )
    )
    await uploadAndGenerate()
    await flush(seconds === 5 ? 4_000 : 58_000)
    expect(mockApi.pdfUploads.get.mock.calls.length).toBeLessThanOrEqual(9)
    expect(mockApi.pdfUploads.create).toHaveBeenCalledOnce()
    expect(mockApi.ai.generate).toHaveBeenCalledOnce()
    expect(mockApi.ai.generate).toHaveBeenCalledWith(expect.objectContaining({ pdfUploadId: "baru" }))
  })

  it("notices a PDF ready after 6.5 seconds within two seconds", async () => {
    const start = Date.now()
    mockApi.pdfUploads.get.mockImplementation(async () =>
      Either.right(
        Date.now() - start >= 6_500 ? detail("baru", 2) : { status: "processing" }
      )
    )
    await uploadAndGenerate()
    await flush(6_500)
    expect(mockApi.ai.generate).toHaveBeenCalledOnce()
  })

  it("ignores an in-flight ready response after leaving the form", async () => {
    const read = pendingApiOk(detail("baru", 2))
    mockApi.pdfUploads.get.mockReturnValueOnce(read.promise)
    await uploadAndGenerate()
    cleanup()
    read.resolve()
    await flush()
    expect(mockApi.ai.generate).not.toHaveBeenCalled()
  })

  it("waits for a slow library refresh and respects Retry-After before refreshing again", async () => {
    const pending = { items: [{ ...summary("baru"), status: "processing" }] }
    const read = pendingApiOk(pending)
    mockApiResolvedValueOnce(mockApi.pdfUploads.list, pending)
    mockApi.pdfUploads.list.mockReturnValueOnce(read.promise)
    mockApiFailOnce(mockApi.pdfUploads.list, new RateLimitedClientError({ retryAfterSec: 30 }))
    mockApiResolvedValue(mockApi.pdfUploads.list, { items: [summary("baru")] })
    await openPdfForm()
    fireEvent.click(screen.getByRole("button", { name: /Dari perpustakaan/i }))
    await flush()
    await flush(8_000)
    expect(mockApi.pdfUploads.list).toHaveBeenCalledTimes(2)
    read.resolve()
    await flush(2_000)
    expect(mockApi.pdfUploads.list).toHaveBeenCalledTimes(3)
    await flush(29_999)
    expect(mockApi.pdfUploads.list).toHaveBeenCalledTimes(3)
    await flush(1)
    expect(mockApi.pdfUploads.list).toHaveBeenCalledTimes(4)
    await flush(60_000)
    expect(mockApi.pdfUploads.list).toHaveBeenCalledTimes(4)
  })
})

describe("new upload with pages that have no readable text", () => {
  it("names the pages in the progress dialog and generates without another click", async () => {
    mockApi.ai.generate.mockReturnValue(new Promise(() => {}))
    mockApiResolvedValue(mockApi.pdfUploads.get, detail("baru", 9, [2, 3, 4, 7]))
    await uploadAndGenerate()

    const warning = within(screen.getByRole("dialog")).getByRole("status")
    expect(warning).toHaveTextContent("Halaman 2–4 dan 7")
    expect(warning).toHaveTextContent("4 dari 9 halaman")
    expect(mockApi.ai.generate).toHaveBeenCalledOnce()
    expect(mockApi.ai.generate).toHaveBeenCalledWith(
      expect.objectContaining({ sourceMode: "pdf_guru", subjectLabel: "IPAS", pdfUploadId: "baru" })
    )
  })

  it("names the pages when the upload is already ready", async () => {
    mockApi.ai.generate.mockReturnValue(new Promise(() => {}))
    mockApiResolvedValue(mockApi.pdfUploads.get, detail("baru", 4, [2, 3, 4]))
    await uploadAndGenerate("ready")

    expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent("Halaman 2–4")
    expect(mockApi.ai.generate).toHaveBeenCalledOnce()
  })

  it.each([
    ["every page has text", detail("baru", 3, [])],
    ["the server does not report coverage", detail("baru", 3)]
  ])("shows no warning when %s", async (_case, ready) => {
    mockApi.ai.generate.mockReturnValue(new Promise(() => {}))
    mockApiResolvedValue(mockApi.pdfUploads.get, ready)
    await uploadAndGenerate()

    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(screen.queryByTestId("pdf-page-gap")).not.toBeInTheDocument()
    expect(mockApi.ai.generate).toHaveBeenCalledOnce()
  })
})

describe("library PDF with pages that have no readable text", () => {
  it("shows the warning before generating, for the selected PDF only", async () => {
    mockApi.pdfUploads.get.mockImplementation(async (id: string) =>
      Either.right(id === "campuran" ? detail(id, 4, [2, 3, 4]) : detail(id, 4, []))
    )
    await openLibrary("campuran", "lengkap")

    fireEvent.click(screen.getByText("campuran.pdf"))
    await flush()
    expect(screen.getByRole("status")).toHaveTextContent("Halaman 2–4")
    expect(mockApi.ai.generate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText("lengkap.pdf"))
    await flush()
    expect(screen.queryByTestId("pdf-page-gap")).not.toBeInTheDocument()
  })

  it("generates at once even when the page check is still loading or fails", async () => {
    mockApiFailOnce(mockApi.pdfUploads.get, new ApiError({ code: "UNKNOWN", status: 500, message: "Database error" }))
    await openLibrary("campuran")

    fireEvent.click(screen.getByText("campuran.pdf"))
    clickGenerate()
    expect(mockApi.ai.generate).toHaveBeenCalledWith(expect.objectContaining({ pdfUploadId: "campuran" }))
    await flush()
    expect(screen.queryByTestId("pdf-page-gap")).not.toBeInTheDocument()
  })
})
