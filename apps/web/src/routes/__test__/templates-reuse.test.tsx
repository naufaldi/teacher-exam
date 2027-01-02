import type * as TanStackRouter from "@tanstack/react-router"
import { ToastProvider } from "@teacher-exam/ui"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockApiFailOnce, mockApiResolvedValue, mockApiResolvedValueOnce } from "../../lib/api-test-utils.js"
import { ApiError } from "../../lib/api.js"
import { makeExam, makeExamWithQuestions } from "../../test/fixtures/exam.js"
import { Route as GenerateRoute } from "../_auth.generate.js"
import { Route as HistoryRoute } from "../_auth.history.js"
import { Route as TemplatesRoute } from "../_auth.templates.js"

const ctx = vi.hoisted(() => ({
  navigate: vi.fn(),
  search: {} as Record<string, string>,
  user: {} as Record<string, unknown>,
  api: {
    ai: { generate: vi.fn() },
    exams: { list: vi.fn(), pollGenerateStream: vi.fn() },
    curriculum: { catalog: vi.fn(), babTopics: vi.fn() },
    pdfUploads: { create: vi.fn(), get: vi.fn(), list: vi.fn(), remove: vi.fn() },
    templates: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      apply: vi.fn(),
      fromExam: vi.fn()
    }
  }
}))
const api = ctx.api

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const orig = await importOriginal<typeof TanStackRouter>()
  return {
    ...orig,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      options: opts,
      useSearch: () => ctx.search,
      useRouteContext: () => ({ user: ctx.user })
    }),
    Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
    useNavigate: () => ctx.navigate,
    useRouter: () => ({ invalidate: vi.fn() }),
    useLocation: () => ({ state: null })
  }
})

vi.mock("../../lib/api.js", async (importOriginal) => {
  const orig = await importOriginal<Record<string, unknown> & { api: object }>()
  return { ...orig, api: { ...orig.api, ...ctx.api } }
})

const NOW = "2026-12-28T03:00:00.000Z"
const grades = [3, 4, 5].map((grade) => ({ grade, phase: grade < 5 ? "B" : "C", availability: "ready" }))
const CATALOG = [
  { key: "bahasa_indonesia", label: "Bahasa Indonesia", family: "bahasa", optional: false, grades },
  { key: "ipas", label: "IPAS", family: "ipas", optional: false, grades },
  {
    key: "matematika",
    label: "Matematika",
    family: "matematika",
    optional: false,
    grades: grades.map((entry) => ({ ...entry, availability: "stubbed" }))
  }
]
const CONFIG = {
  sourceMode: "default",
  subject: "ipas",
  grade: 4,
  difficulty: "sulit",
  topics: ["Bab 1: Tumbuhan"],
  reviewMode: "slow",
  examType: "sts",
  totalSoal: 12,
  composition: { mcqSingle: 8, mcqMulti: 3, trueFalse: 1 },
  classContext: "Banyakkan soal eksperimen"
}
const PDF_CONFIG = {
  ...CONFIG,
  sourceMode: "pdf_guru",
  subject: undefined,
  subjectLabel: "Seni Budaya",
  topics: ["Alat musik tradisional"],
  freeTopic: "Alat musik tradisional",
  pdfUploadId: "pdf-1"
}
const PDF = { id: "pdf-1", status: "ready", filename: "musik.pdf", fileSize: 10, createdAt: NOW, readyAt: NOW }
const TEMPLATE = {
  id: "tpl-1",
  userId: "guru-1",
  name: "UTS IPAS",
  description: null,
  config: CONFIG,
  usageCount: 2,
  createdAt: NOW,
  updatedAt: NOW
}
const notFound = new ApiError({ code: "NOT_FOUND", status: 404, message: "Not found" })

function renderRoute(route: unknown) {
  const Page = (route as { options: { component: React.ComponentType } }).options.component
  return render(
    <ToastProvider>
      <Page />
    </ToastProvider>
  )
}

async function openGenerate(search: Record<string, string> = {}) {
  ctx.search = search
  renderRoute(GenerateRoute)
  await screen.findByLabelText("Jumlah Soal")
}

async function generate() {
  const button = screen.getByRole("button", { name: /buat \d+ soal/i })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
  await waitFor(() => expect(api.ai.generate).toHaveBeenCalled())
  return api.ai.generate.mock.calls[0]?.[0]
}

function choose(label: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }))
  fireEvent.click(screen.getByRole("option", { name: option }))
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
  ctx.search = {}
  ctx.user = { id: "guru-1", gradesTaught: [3, 5], subjectsTaught: ["ipas"] }
  ctx.navigate.mockResolvedValue(undefined)
  mockApiResolvedValue(api.curriculum.catalog, CATALOG)
  mockApiResolvedValue(api.curriculum.babTopics, [
    { bab: 1, title: "Tumbuhan", label: "Bab 1: Tumbuhan" },
    { bab: 2, title: "Wujud Zat", label: "Bab 2: Wujud Zat" }
  ])
  mockApiResolvedValue(api.ai.generate, { kind: "sync", exam: makeExamWithQuestions("exam-new") })
  mockApiResolvedValue(api.pdfUploads.list, { items: [PDF] })
  mockApiResolvedValue(api.pdfUploads.get, PDF)
  mockApiResolvedValue(api.templates.list, [TEMPLATE])
})

describe("Generate defaults", () => {
  it("starts from the profile and stays editable", async () => {
    await openGenerate()
    expect(screen.getByTestId("generate-choice-summary")).toHaveTextContent("Kelas 3 · IPAS")
    await waitFor(() => expect(api.curriculum.babTopics).toHaveBeenCalledWith("ipas", 3))
    choose("Kelas", "Kelas 5 SD")
    choose("Mata Pelajaran", "Bahasa Indonesia")
    expect(screen.getByTestId("generate-choice-summary")).toHaveTextContent("Kelas 5 · Bahasa Indonesia")
  })

  it("prefers the last used choice of the same teacher", async () => {
    mockApiResolvedValue(api.templates.fromExam, { ...CONFIG, title: "Lama" })
    await openGenerate({ from: "exam-1" })
    await generate()
    cleanup()

    await openGenerate()
    expect(screen.getByTestId("generate-choice-summary")).toHaveTextContent("Kelas 4 · IPAS")
    cleanup()

    ctx.user = { ...ctx.user, id: "guru-2" }
    await openGenerate()
    expect(screen.getByTestId("generate-choice-summary")).toHaveTextContent("Kelas 3 · IPAS")
  })
})

describe("Reusing a sheet's settings", () => {
  it("prefills every stored setting", async () => {
    mockApiResolvedValue(api.templates.fromExam, { ...CONFIG, title: "UTS Lama" })
    await openGenerate({ from: "exam-1" })
    expect(api.templates.fromExam).toHaveBeenCalledWith("exam-1")
    expect(screen.getByText(/UTS Lama/)).toBeInTheDocument()
    expect(await generate()).toMatchObject(CONFIG)
  })

  it("prefills a PDF setup with its custom subject and free topic", async () => {
    const { subject: _subject, ...pdfConfig } = PDF_CONFIG
    mockApiResolvedValue(api.templates.fromExam, { ...pdfConfig, title: "Seni" })
    await openGenerate({ from: "exam-2" })
    expect(await generate()).toMatchObject(pdfConfig)
  })

  it("names unavailable topics and keeps the rest", async () => {
    mockApiResolvedValue(api.templates.fromExam, {
      ...CONFIG,
      title: "Lama",
      topics: ["Bab 1: Tumbuhan", "Bab 9: Hilang"]
    })
    await openGenerate({ from: "exam-1" })
    expect(screen.getByRole("status", { name: "Pengaturan tersimpan" })).toHaveTextContent(
      /Bab 9: Hilang.*tidak tersedia|tidak tersedia.*Bab 9: Hilang/
    )
    expect(await generate()).toMatchObject(CONFIG)
  })

  it("lets the teacher keep an unlisted topic as a custom topic", async () => {
    mockApiResolvedValue(api.templates.fromExam, { ...CONFIG, title: "Lama", topics: ["Kebun sekolah"] })
    await openGenerate({ from: "exam-1" })
    fireEvent.click(screen.getByRole("button", { name: "Pakai sebagai topik kustom" }))
    expect(await generate()).toMatchObject({ topics: ["Kebun sekolah"] })
  })

  it("says when the saved subject is unavailable", async () => {
    mockApiResolvedValue(api.templates.fromExam, { ...CONFIG, title: "Lama", subject: "matematika" })
    await openGenerate({ from: "exam-1" })
    expect(screen.getByRole("status", { name: "Pengaturan tersimpan" })).toHaveTextContent(
      /Matematika.*tidak tersedia/
    )
    expect(screen.getByLabelText("Jumlah Soal")).toHaveValue(12)
  })

  it.each([["pdf-1"], [undefined]])("says when the saved PDF (%s) is unavailable", async (pdfUploadId) => {
    mockApiFailOnce(api.pdfUploads.get, notFound)
    mockApiResolvedValue(api.templates.fromExam, { ...PDF_CONFIG, pdfUploadId, title: "Seni" })
    await openGenerate({ from: "exam-2" })
    expect(screen.getByRole("status", { name: "Pengaturan tersimpan" })).toHaveTextContent(/PDF.*tidak tersedia/)
    expect(screen.getByLabelText("Topik bebas")).toHaveValue("Alat musik tradisional")
    expect(screen.getByLabelText("Mata Pelajaran")).toHaveValue("Seni Budaya")
  })

  it("falls back to the defaults when the sheet cannot be loaded", async () => {
    mockApiFailOnce(api.templates.fromExam, notFound)
    await openGenerate({ from: "gone" })
    expect(screen.getByRole("status", { name: "Pengaturan tersimpan" })).toHaveTextContent(/gagal dimuat/)
    expect(screen.getByTestId("generate-choice-summary")).toHaveTextContent("Kelas 3 · IPAS")
  })

  it("accepts the reuse search params", () => {
    const { validateSearch } = (GenerateRoute as unknown as {
      options: { validateSearch: (search: object) => object }
    }).options
    expect(validateSearch({ from: "exam-1" })).toEqual({ from: "exam-1" })
    expect(validateSearch({ template: "tpl-1" })).toEqual({ template: "tpl-1" })
  })

  it.each(["draft", "final"] as const)("offers reuse from the Riwayat overflow of a %s sheet", async (status) => {
    mockApiResolvedValue(api.exams.list, [makeExam({ id: "exam-7", status })])
    renderRoute(HistoryRoute)
    fireEvent.click(await screen.findByRole("button", { name: "Aksi lain" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Buat lagi dengan pengaturan ini" }))
    expect(ctx.navigate).toHaveBeenCalledWith({ to: "/generate", search: { from: "exam-7" } })
  })
})

describe("Saving a template from Generate", () => {
  async function save(name: string) {
    const open = screen.getByRole("button", { name: "Simpan sebagai template" })
    await waitFor(() => expect(open).toBeEnabled())
    fireEvent.click(open)
    const dialog = within(screen.getByRole("dialog"))
    fireEvent.change(dialog.getByLabelText("Nama template"), { target: { value: name } })
    fireEvent.click(dialog.getByRole("button", { name: "Simpan template" }))
  }

  it("is disabled until the setup is complete", async () => {
    await openGenerate()
    expect(screen.getByRole("button", { name: "Simpan sebagai template" })).toBeDisabled()
  })

  it("stores the current setup under the given name", async () => {
    mockApiResolvedValue(api.templates.fromExam, { ...CONFIG, title: "Lama" })
    mockApiResolvedValueOnce(api.templates.create, { ...TEMPLATE, name: "Mingguan" })
    await openGenerate({ from: "exam-1" })
    await save("  Mingguan ")
    expect(await screen.findByText(/Template “Mingguan” tersimpan/)).toBeInTheDocument()
    expect(api.templates.create).toHaveBeenCalledWith({ name: "Mingguan", config: CONFIG })
    expect(screen.getByRole("link", { name: "Lihat template" })).toHaveAttribute("href", "/templates")
  })

  it("uploads a newly chosen PDF so the template can reuse it", async () => {
    mockApiResolvedValueOnce(api.pdfUploads.create, { ...PDF, id: "pdf-new", status: "processing" })
    mockApiResolvedValueOnce(api.templates.create, TEMPLATE)
    await openGenerate()
    fireEvent.click(screen.getByRole("radio", { name: "PDF saya saja" }))
    fireEvent.change(screen.getByLabelText("Mata Pelajaran"), { target: { value: "Seni Budaya" } })
    fireEvent.change(screen.getByLabelText("Topik bebas"), { target: { value: "Alat musik tradisional" } })
    fireEvent.change(screen.getByLabelText("Pilih file PDF"), {
      target: { files: [new File(["%PDF-1.4"], "baru.pdf", { type: "application/pdf" })] }
    })
    await save("Seni")
    await waitFor(() =>
      expect(api.templates.create).toHaveBeenCalledWith({
        name: "Seni",
        config: expect.objectContaining({
          sourceMode: "pdf_guru",
          subjectLabel: "Seni Budaya",
          freeTopic: "Alat musik tradisional",
          topics: ["Alat musik tradisional"],
          pdfUploadId: "pdf-new"
        })
      })
    )
    expect(api.templates.create.mock.calls[0]?.[0].config).not.toHaveProperty("subject")
  })

  it("keeps the dialog open when saving fails", async () => {
    mockApiResolvedValue(api.templates.fromExam, { ...CONFIG, title: "Lama" })
    mockApiFailOnce(api.templates.create, notFound)
    await openGenerate({ from: "exam-1" })
    await save("Mingguan")
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent(/gagal disimpan/)
  })
})

describe("/templates", () => {
  it("lists templates with their setup", async () => {
    renderRoute(TemplatesRoute)
    const item = within(await screen.findByRole("listitem", { name: "UTS IPAS" }))
    expect(item.getByText(/IPAS · Kelas 4/)).toBeInTheDocument()
    expect(item.getByText("Bab 1: Tumbuhan")).toBeInTheDocument()
    expect(item.getByText("12 soal")).toBeInTheDocument()
  })

  it("applies a template in Generate", async () => {
    renderRoute(TemplatesRoute)
    fireEvent.click(await screen.findByRole("button", { name: "Pakai template" }))
    expect(ctx.navigate).toHaveBeenCalledWith({ to: "/generate", search: { template: "tpl-1" } })
    cleanup()

    mockApiResolvedValue(api.templates.apply, { ...CONFIG, templateId: "tpl-1" })
    await openGenerate({ template: "tpl-1" })
    expect(api.templates.apply).toHaveBeenCalledWith("tpl-1")
    expect(await generate()).toMatchObject(CONFIG)
  })

  it("renames a template", async () => {
    mockApiResolvedValueOnce(api.templates.update, { ...TEMPLATE, name: "Nama baru" })
    renderRoute(TemplatesRoute)
    fireEvent.click(await screen.findByRole("button", { name: "Ganti nama" }))
    const input = screen.getByLabelText("Nama template")
    expect(input).toHaveValue("UTS IPAS")
    fireEvent.change(input, { target: { value: "Nama baru" } })
    fireEvent.click(screen.getByRole("button", { name: "Simpan nama" }))
    expect(await screen.findByRole("listitem", { name: "Nama baru" })).toBeInTheDocument()
    expect(api.templates.update).toHaveBeenCalledWith("tpl-1", { name: "Nama baru" })
  })

  it("deletes a template after confirmation", async () => {
    mockApiResolvedValueOnce(api.templates.remove, undefined)
    renderRoute(TemplatesRoute)
    fireEvent.click(await screen.findByRole("button", { name: "Hapus" }))
    expect(api.templates.remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Ya, hapus" }))
    expect(await screen.findByText("Belum ada template")).toBeInTheDocument()
    expect(api.templates.remove).toHaveBeenCalledWith("tpl-1")
  })

  it("explains how to create a template when empty", async () => {
    mockApiResolvedValue(api.templates.list, [])
    renderRoute(TemplatesRoute)
    expect(await screen.findByText("Belum ada template")).toBeInTheDocument()
    expect(screen.getByText(/Simpan sebagai template/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Buka Generate" })).toHaveAttribute("href", "/generate")
  })

  it("retries after a failed load", async () => {
    mockApiFailOnce(api.templates.list, notFound)
    renderRoute(TemplatesRoute)
    fireEvent.click(await screen.findByRole("button", { name: "Coba lagi" }))
    expect(await screen.findByRole("listitem", { name: "UTS IPAS" })).toBeInTheDocument()
  })
})
