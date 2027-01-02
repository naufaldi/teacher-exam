import { cleanup, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, deferred, type FakeApi, fill, sequence } from "../../__test__/render-route.js"
import {
  attachPdf,
  CATALOG,
  dialog,
  fillPdfForm,
  flush,
  FROM_SAVED,
  GENERATE,
  generate,
  generateButton,
  LIBRARY,
  openGenerate,
  pdf,
  PDF_CONFIG,
  pdfRoute,
  pickTopic,
  press,
  rateLimited,
  SAVED,
  saved,
  sidebar,
  teacher,
  TOPIC,
  UPLOAD
} from "./generate/setup.js"

const pending = pdf("pdf-1", { status: "processing" })
const gap = (pagesWithoutText: Array<number>) => pdf("pdf-1", { pageCount: 9, pagesWithoutText })
const hanging = () => deferred().handler

async function openPdfForm(api: FakeApi = {}) {
  const view = await openGenerate(api, teacher())
  fillPdfForm()
  return view
}

async function uploadAndGenerate(api: FakeApi = {}) {
  const view = await openGenerate({
    [SAVED]: saved({ ...PDF_CONFIG, pdfUploadId: undefined }),
    [UPLOAD]: pending,
    ...api
  }, { search: FROM_SAVED })
  attachPdf()
  await press(generateButton())
  return view
}

describe("Generate from a PDF", () => {
  it("validates the form and generates from a library PDF without the catalog (#233)", async () => {
    const view = await openPdfForm({ [CATALOG]: [] })
    expect(screen.getByText(/Gunakan Periksa kurikulum/)).toBeInTheDocument()
    expect(screen.getByTestId("generate-trust-footer")).toHaveTextContent(
      "AI akan membuat 20 soal berdasarkan PDF yang dipilih"
    )
    fill("Topik bebas", "pendek")
    await press(generateButton())
    expect(screen.getByText(/Pilih atau upload PDF/)).toBeInTheDocument()
    expect(screen.getByText(/Topik bebas wajib diisi/)).toBeInTheDocument()
    expect(view.sent(GENERATE)).toEqual([])

    fill("Topik bebas", "Gerak dasar permainan bola")
    await press("Dari perpustakaan")
    await press("pdf-1.pdf")
    expect(screen.queryByText(/wajib diisi \(|Pilih atau upload PDF/)).toBeNull()
    expect(sidebar()).toHaveTextContent(/5\/5.*PDF saya saja.*pdf-1\.pdf/)
    expect(screen.getByLabelText(/Sertakan gambar dari PDF/)).toBeDisabled()
    expect(await generate(view)).toEqual({
      sourceMode: "pdf_guru",
      subjectLabel: "PJOK",
      grade: 5,
      difficulty: "campuran",
      topics: ["Gerak dasar permainan bola"],
      freeTopic: "Gerak dasar permainan bola",
      pdfUploadId: "pdf-1",
      reviewMode: "fast",
      examType: "formatif",
      totalSoal: 20,
      composition: { mcqSingle: 20, mcqMulti: 0, trueFalse: 0 },
      asyncJob: false
    })
  })

  it("combines textbook topics with a PDF and resets when returning to the textbook", async () => {
    const view = await openPdfForm()
    attachPdf()
    await press(screen.getByLabelText("Buku Siswa"))
    expect(screen.queryByLabelText("Topik bebas")).toBeNull()
    await press("PDF saya saja")
    expect(screen.getByLabelText("Topik bebas")).toHaveValue("")
    expect(screen.getByLabelText("Pilih file PDF")).toBeInTheDocument()
    await press("Buku Siswa + PDF saya")
    await pickTopic()
    attachPdf()
    expect(await generate(view)).toMatchObject({
      sourceMode: "combine",
      subject: "bahasa_indonesia",
      topics: [TOPIC],
      pdfUploadId: "pdf-1"
    })
  })

  it.each([[6_500, 8_500], [55_000, 60_000]])(
    "waits for a PDF ready after %i ms within nine reads",
    async (readyAfter, wait) => {
      const start = Date.now()
      const view = await uploadAndGenerate({ [pdfRoute()]: () => Date.now() - start >= readyAfter ? pdf() : pending })
      expect(view.sent(GENERATE)).toEqual([])
      await flush(wait)
      expect(view.sent(pdfRoute()).length).toBeLessThanOrEqual(9)
      expect(view.sent(UPLOAD)).toHaveLength(1)
      expect(view.sent(GENERATE)).toMatchObject([{ pdfUploadId: "pdf-1" }])
    }
  )

  it("stops waiting after 60 seconds and retries without uploading again", async () => {
    const view = await uploadAndGenerate({ [pdfRoute()]: pending })
    await flush(60_000)
    expect(dialog()).toHaveTextContent("PDF masih diproses setelah 60 detik. Coba lagi tanpa mengunggah ulang.")
    expect(sidebar()).toHaveTextContent("baru.pdf")
    view.routes[pdfRoute()] = pdf()
    await press("Coba lagi")
    await flush(2_000)
    expect(view.sent(UPLOAD)).toHaveLength(1)
    expect(view.sent(GENERATE)).toMatchObject([{ pdfUploadId: "pdf-1" }])
  })

  it.each([
    [
      { [pdfRoute()]: pdf("pdf-1", { status: "failed", errorMessage: "PDF hasil scan belum didukung" }) },
      "PDF hasil scan belum didukung"
    ],
    [{ [pdfRoute()]: apiError(500, "Gagal membaca") }, "Gagal membaca"],
    [{ [UPLOAD]: apiError(400, "PDF terlalu besar") }, "PDF terlalu besar"],
    [{ [UPLOAD]: rateLimited(10) }, "Permintaan generate timeout"]
  ])("reports an upload problem without generating: %#", async (api, message) => {
    const view = await uploadAndGenerate(api)
    await flush(2_000)
    expect(dialog()).toHaveTextContent(message)
    expect(view.sent(GENERATE)).toEqual([])
  })

  it("ignores an in-flight reply after leaving the form", async () => {
    const read = deferred()
    const view = await uploadAndGenerate({ [pdfRoute()]: read.handler })
    await flush(2_000)
    cleanup()
    read.resolve(pdf())
    await flush()
    expect(view.sent(GENERATE)).toEqual([])
  })

  it.each([
    ["processing", gap([2, 3, 4, 7]), "Halaman 2–4 dan 7 (4 dari 9 halaman)"],
    ["ready", gap([2, 3, 4]), "Halaman 2–4 (3 dari 9 halaman)"],
    ["processing", gap([]), null],
    ["processing", pdf("pdf-1", { pageCount: 3 }), null]
  ])("names unreadable pages while generating from a %s upload (%#)", async (status, detail, warning) => {
    const view = await uploadAndGenerate({
      [UPLOAD]: pdf("pdf-1", { status }),
      [pdfRoute()]: detail,
      [GENERATE]: hanging()
    })
    await flush(2_000)
    const notice = within(dialog()).queryByTestId("pdf-page-gap")?.textContent ?? null
    expect(notice).toEqual(warning && expect.stringContaining(warning))
    expect(view.sent(GENERATE)).toMatchObject([{ pdfUploadId: "pdf-1" }])
  })

  it("warns about unreadable pages of the selected library PDF only", async () => {
    const view = await openPdfForm({
      [LIBRARY]: { items: [pdf(), pdf("pdf-2")] },
      [pdfRoute()]: gap([2, 3, 4]),
      [pdfRoute("pdf-2")]: apiError(500)
    })
    await press("Dari perpustakaan")
    await press("pdf-1.pdf")
    expect(screen.getByRole("status")).toHaveTextContent("Halaman 2–4")
    await press("pdf-2.pdf")
    expect(screen.queryByTestId("pdf-page-gap")).toBeNull()
    expect(await generate(view)).toMatchObject({ pdfUploadId: "pdf-2" })
  })

  it("refreshes pending library PDFs one request at a time and respects Retry-After", async () => {
    const waiting = { items: [pending] }
    const slow = deferred()
    const view = await openPdfForm({
      [LIBRARY]: sequence(waiting, slow.handler, rateLimited(30), { items: [pdf()] })
    })
    await press("Dari perpustakaan")
    expect(screen.getByText("Sedang diproses")).toBeInTheDocument()
    await flush(8_000)
    expect(view.sent(LIBRARY)).toHaveLength(2)
    slow.resolve(waiting)
    await flush()
    await flush(2_000)
    await flush(29_999)
    expect(view.sent(LIBRARY)).toHaveLength(3)
    await flush(1)
    await flush(60_000)
    expect(view.sent(LIBRARY)).toHaveLength(4)
    expect(screen.getByText("Siap")).toBeInTheDocument()
  })

  it("deletes a library PDF after confirmation", async () => {
    const remove = "DELETE /api/pdf-uploads/pdf-1"
    const view = await openPdfForm({ [remove]: undefined })
    await press("Dari perpustakaan")
    await press("pdf-1.pdf")
    await press(screen.getByLabelText("Hapus pdf-1.pdf"))
    expect(dialog()).toHaveTextContent("pdf-1.pdf akan dihapus")
    await press("Batal")
    expect(view.sent(remove)).toEqual([])
    await press(screen.getByLabelText("Hapus pdf-1.pdf"))
    await press("Hapus")
    expect(view.sent(remove)).toHaveLength(1)
    expect(screen.getByText(/Belum ada PDF di perpustakaan/)).toBeInTheDocument()
    expect(sidebar()).not.toHaveTextContent("pdf-1.pdf")
  })
})
