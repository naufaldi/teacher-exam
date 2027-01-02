import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { classifyCatalogueItem, collectAndDownloadSibiBooks } from "../lib/curriculum-download-books"

const pdfUrl = (file: string) => `https://static-sc.cloudapp.web.id/content/pdf/bukuteks/kurikulum21/${file}`
const baseItem = {
  title: "Bahasa Indonesia Aku Bisa! untuk SD/MI Kelas I (Edisi Revisi)",
  attachment: pdfUrl("Bahasa_Indonesia_BS_KLS_I_Rev.pdf"),
  class: "1",
  level: "SD/MI",
  subject: "bahasa_indonesia",
  type: "pdf",
  book_type: "buku_siswa",
  taxonomy_name: "Buku PDF"
}
const classify = (changes: Record<string, string | null>) => classifyCatalogueItem({ ...baseItem, ...changes })

it("keeps scoped SD student PDFs, whatever the subject casing or legacy book type", () => {
  expect(classify({})).toMatchObject({ grade: 1, subjectKey: "bahasa_indonesia", reason: "keep" })
  expect(
    classify({
      title: "Matematika untuk SD/MI Kelas V",
      attachment: "https://static.sc.cloudapp.web.id/content/pdf/bukuteks/kurikulum21/Indonesia_BS_KLS_III_Rev+.pdf",
      class: "5",
      subject: "Bahasa_Inggris",
      book_type: "Buku PDF"
    })
  ).toMatchObject({ reason: "keep", subjectKey: "bahasa_inggris", filename: "Indonesia_BS_KLS_III_Rev+.pdf" })
})

it.each([
  ["excluded_title", { title: "Buku Panduan Guru Matematika untuk SD/MI Kelas I", subject: "matematika" }],
  ["excluded_title", { title: "Buku Audio Bahasa Indonesia", type: "audio" }],
  ["excluded_title", { title: "Buku Kelas I Tema 1 Diriku" }],
  ["not_buku_siswa", { book_type: "buku_guru" }],
  ["not_buku_pdf_taxonomy", { taxonomy_name: "Buku Audio" }],
  ["not_pdf_type", { type: "audio" }],
  ["not_sd_mi", { title: "Bahasa Indonesia untuk SMP Kelas VII", level: "SMP/MTS", class: "7" }],
  ["out_of_scope_subject", { subject: null }],
  ["out_of_scope_subject", { title: "Muatan Lokal untuk SD Kelas I", subject: "muatan_lokal" }],
  ["not_official_pdf_url", { attachment: "https://example.com/book.pdf" }],
  ["not_official_pdf_url", { attachment: "https://static-sc.cloudapp.web.id/content/image/cover.png" }],
  ["unsafe_pdf_filename", { attachment: pdfUrl("%2e%2e%2fowned.pdf") }]
])("rejects a catalogue row as %s", (reason, changes) => {
  expect(classify(changes).reason).toBe(reason)
})

it("discovers scoped books across catalogue pages and downloads each PDF once", async () => {
  const pages: Record<string, Array<object>> = {
    "0": [{ ...baseItem, slug: "matematika-i", subject: "matematika", attachment: pdfUrl("Matematika-I.pdf") }],
    "100": [{ ...baseItem, slug: "pancasila-ii", class: "2", attachment: pdfUrl("Pancasila-II.pdf") }]
  }
  let body = "%PDF-1.7"
  const fetchImpl = (async (input: string) => {
    const url = new URL(input)
    if (url.pathname.endsWith(".pdf")) return new Response(body)
    const results = pages[url.searchParams.get("offset") ?? ""] ?? []
    return Response.json({ status: "success", totalSize: results.length > 0 ? 101 : 0, results })
  }) as typeof fetch
  const pdfDir = mkdtempSync(join(tmpdir(), "curriculum-download-books-"))
  const collect = async (dryRun = false) =>
    (await collectAndDownloadSibiBooks({ dryRun, fetchImpl, pdfDir })).map((row) => `${row.filename} ${row.status}`)

  expect(await collect(true)).toEqual(["Matematika-I.pdf dry_run", "Pancasila-II.pdf dry_run"])
  body = "<html>"
  expect(await collect()).toEqual(["Matematika-I.pdf failed", "Pancasila-II.pdf failed"])
  body = "%PDF-1.7"
  expect(await collect()).toEqual(["Matematika-I.pdf downloaded", "Pancasila-II.pdf downloaded"])
  expect(await collect()).toEqual(["Matematika-I.pdf skipped_existing", "Pancasila-II.pdf skipped_existing"])
})
