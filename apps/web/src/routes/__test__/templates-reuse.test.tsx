import { cleanup, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, type FakeApi, fill, renderRoute, sequence } from "../../__test__/render-route.js"
import { readGenerateDefaults } from "../../lib/generate-defaults.js"
import { makeExam } from "../../test/fixtures/exam.js"
import { Route as HistoryRoute } from "../_auth.history.js"
import { Route as TemplatesRoute } from "../_auth.templates.js"
import {
  attachPdf,
  CONFIG,
  dialog,
  fillPdfForm,
  flush,
  FROM_SAVED,
  generate,
  NOW,
  openGenerate,
  pdf,
  PDF_CONFIG,
  pdfRoute,
  pick,
  press,
  SAVED,
  saved,
  teacher,
  TOPIC,
  UPLOAD
} from "./generate/setup.js"

const LIST = "GET /api/templates"
const CREATE = "POST /api/templates"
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
const summary = () => screen.getByTestId("generate-choice-summary")
const notice = () => screen.getByRole("status", { name: "Pengaturan tersimpan" })
const openSaved = (api: FakeApi = {}) => openGenerate(api, { ...teacher(3, "ipas"), search: FROM_SAVED })

async function open(route: typeof TemplatesRoute | typeof HistoryRoute, url: string, api: FakeApi) {
  const view = await renderRoute(route, url, api)
  await flush()
  return view
}
const openTemplates = (api: FakeApi = {}) => open(TemplatesRoute, "/templates", { [LIST]: [TEMPLATE], ...api })

async function save(name: string) {
  await press("Simpan sebagai template")
  fill("Nama template", name, dialog())
  await press("Simpan template")
}

describe("Reusing Generate settings", () => {
  it("starts from the profile and stays editable", async () => {
    await openGenerate({}, teacher(3, "ipas"))
    expect(summary()).toHaveTextContent("Kelas 3 · IPAS")
    expect(screen.getByText("Simpan sebagai template")).toBeDisabled()
    await pick("Kelas", "Kelas 5 SD")
    await pick("Mata Pelajaran", "Bahasa Indonesia")
    expect(summary()).toHaveTextContent("Kelas 5 · Bahasa Indonesia")
  })

  it("prefills a sheet's settings and remembers the choice for the same teacher", async () => {
    const view = await openSaved()
    expect(notice()).toHaveTextContent("UTS Lama")
    expect(await generate(view)).toMatchObject(CONFIG)
    cleanup()
    await openGenerate({}, teacher(3, "ipas"))
    expect(summary()).toHaveTextContent("Kelas 4 · IPAS")
    expect(readGenerateDefaults({ ...teacher(3, "ipas").user, id: "guru-2" })).toMatchObject({ grade: 3 })
  })

  it("prefills a PDF setup with its custom subject and free topic", async () => {
    const view = await openSaved({ [SAVED]: saved(PDF_CONFIG) })
    expect(await generate(view)).toEqual({ ...PDF_CONFIG, asyncJob: false })
  })

  it.each([[false, [TOPIC]], [true, [TOPIC, "Kebun sekolah"]]])(
    "names unavailable topics (restored: %s)",
    async (restore, topics) => {
      const view = await openSaved({ [SAVED]: saved({ ...CONFIG, topics: [TOPIC, "Kebun sekolah"] }) })
      expect(notice()).toHaveTextContent(/tidak tersedia.*Kebun sekolah/)
      if (restore) await press("Pakai sebagai topik kustom")
      expect(await generate(view)).toMatchObject({ ...CONFIG, topics })
    }
  )

  it.each([
    [{ [SAVED]: saved({ ...CONFIG, subject: "matematika" }) }, /Matematika.*tidak tersedia/],
    [{ [SAVED]: saved(PDF_CONFIG), [pdfRoute()]: apiError(404) }, /PDF.*tidak tersedia/],
    [{ [SAVED]: saved({ ...PDF_CONFIG, pdfUploadId: undefined }) }, /PDF.*tidak tersedia/],
    [{ [SAVED]: saved(PDF_CONFIG), [pdfRoute()]: apiError(500) }, /PDF.*gagal dimuat/]
  ])("warns about unavailable settings and keeps the rest: %#", async (api, warning) => {
    await openSaved(api)
    expect(notice()).toHaveTextContent(warning)
    expect(screen.getByLabelText("Jumlah Soal")).toHaveValue(12)
  })

  it("falls back to the defaults when the sheet cannot be loaded", async () => {
    await openSaved({ [SAVED]: apiError(404) })
    expect(notice()).toHaveTextContent(/gagal dimuat/)
    expect(summary()).toHaveTextContent("Kelas 3 · IPAS")
  })

  it.each(["draft", "final"] as const)("offers reuse from Riwayat for a %s sheet", async (status) => {
    const { router } = await open(HistoryRoute, "/history", { "GET /api/exams": [makeExam({ id: "exam-7", status })] })
    await press(screen.getByLabelText("Aksi lain"))
    await press(screen.getByRole("menuitem", { name: "Buat lagi dengan pengaturan ini" }))
    expect(router.state.location).toMatchObject({ pathname: "/generate", search: { from: "exam-7" } })
  })
})

describe("Saving a template", () => {
  it("stores the setup under the given name after a failed attempt", async () => {
    const view = await openSaved({ [CREATE]: sequence(apiError(500), { ...TEMPLATE, name: "Mingguan" }) })
    await save("  Mingguan ")
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(/gagal disimpan/)
    await press("Simpan template")
    expect(view.sent(CREATE).at(-1)).toEqual({ name: "Mingguan", config: CONFIG })
    expect(screen.getByText(/Template “Mingguan” tersimpan/)).toBeInTheDocument()
    expect(screen.getByText("Lihat template")).toHaveAttribute("href", "/templates")
  })

  it("uploads a newly chosen PDF with the template", async () => {
    const view = await openGenerate(
      { [UPLOAD]: pdf("pdf-new", { status: "processing" }), [CREATE]: TEMPLATE },
      teacher()
    )
    fillPdfForm("Seni Budaya", "Alat musik tradisional")
    attachPdf()
    await save("Seni")
    const { config } = view.sent(CREATE)[0]
    expect(config).toMatchObject({
      sourceMode: "pdf_guru",
      subjectLabel: "Seni Budaya",
      freeTopic: "Alat musik tradisional",
      topics: ["Alat musik tradisional"],
      pdfUploadId: "pdf-new"
    })
    expect(config).not.toHaveProperty("subject")
  })
})

describe("Templates route", () => {
  it("applies a template in Generate", async () => {
    const { router } = await openTemplates({ [LIST]: sequence(apiError(500), [TEMPLATE]) })
    await press("Coba lagi")
    expect(screen.getByLabelText("UTS IPAS")).toHaveTextContent(`IPAS · Kelas 4${TOPIC}`)
    expect(screen.getByText("12 soal")).toBeInTheDocument()
    await press("Pakai template")
    expect(router.state.location).toMatchObject({ pathname: "/generate", search: { template: "tpl-1" } })
    cleanup()
    const view = await openGenerate({ "POST /api/templates/tpl-1/apply": { ...CONFIG, templateId: "tpl-1" } }, {
      search: "?template=tpl-1"
    })
    expect(await generate(view)).toMatchObject(CONFIG)
  })

  it("renames and deletes a template", async () => {
    const rename = "PATCH /api/templates/tpl-1"
    const remove = "DELETE /api/templates/tpl-1"
    const { sent } = await openTemplates({
      [LIST]: [{ ...TEMPLATE, config: PDF_CONFIG }],
      [rename]: { ...TEMPLATE, name: "Nama baru" },
      [remove]: sequence(apiError(500), undefined)
    })
    expect(screen.getByLabelText("UTS IPAS")).toHaveTextContent(/Seni Budaya · Kelas 4.*PDF saya saja/)
    await press("Ganti nama")
    expect(screen.getByLabelText("Nama template")).toHaveValue("UTS IPAS")
    fill("Nama template", "Nama baru")
    await press("Simpan nama")
    expect(sent(rename)).toEqual([{ name: "Nama baru" }])

    await press("Hapus")
    expect(sent(remove)).toEqual([])
    await press("Ya, hapus")
    expect(screen.getByText("Template gagal dihapus. Coba lagi.")).toBeInTheDocument()
    await press("Batal")
    expect(screen.getByLabelText("Nama baru")).toBeInTheDocument()
    await press("Hapus")
    await press("Ya, hapus")
    expect(screen.getByText("Belum ada template")).toBeInTheDocument()
    expect(screen.getByText(/Simpan sebagai template/)).toBeInTheDocument()
    expect(screen.getByText("Buka Generate")).toHaveAttribute("href", "/generate")
  })
})
