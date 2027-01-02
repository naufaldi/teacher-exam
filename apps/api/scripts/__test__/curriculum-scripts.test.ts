import type { CurriculumSourceManifestItem } from "@teacher-exam/shared"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { createTestApp } from "../../src/__test__/sqlite-test-app"
import { indexCorpusSubjectGrade, listReadyCorpusTargets } from "../../src/lib/retrieval/index-corpus"
import { resolveExtractionTargets } from "../lib/curriculum-extract-targets"
import { collectCurriculumList, collectCurriculumStats, formatCurriculumStats } from "../lib/curriculum-report"
import { mergeBab } from "../lib/merge-bab"
import { planChunksFromPageSizes } from "../lib/pdf-split"

const ready: CurriculumSourceManifestItem = {
  subjectKey: "matematika",
  label: "Matematika",
  grade: 5,
  phase: "C",
  curriculumVersion: "merdeka-2025",
  sourceType: "sibi_pdf",
  sourceFilename: "Matematika-BS-KLS-V.pdf",
  status: "ready"
}
const missing: CurriculumSourceManifestItem = {
  ...ready,
  grade: 2,
  phase: "A",
  sourceFilename: "Matematika-BS-KLS-II.pdf",
  status: "missing"
}
const manifest = [missing, ready]

it("extracts and indexes ready books, and a sourced book that is not ready only when named", () => {
  expect(resolveExtractionTargets({ bookFilter: null, manifest }).map((target) => target.slug)).toEqual([
    "matematika-kelas-5"
  ])
  expect(resolveExtractionTargets({ bookFilter: "matematika-kelas-2", manifest })).toEqual([{
    grade: 2,
    phase: "A",
    pdfFilename: "Matematika-BS-KLS-II.pdf",
    slug: "matematika-kelas-2",
    subject: "Matematika",
    subjectKey: "matematika"
  }])
  expect(listReadyCorpusTargets(manifest)).toEqual([{ subjectKey: "matematika", grade: 5 }])
})

it("reports PDF readiness from the PDF directory only and counts markdown sections", () => {
  const root = mkdtempSync(join(tmpdir(), "teacher-exam-curriculum-"))
  const input = { manifest, pdfDir: join(root, "pdf"), mdDir: join(root, "md") }
  mkdirSync(input.pdfDir)
  mkdirSync(input.mdDir)
  writeFileSync(join(root, "Matematika-BS-KLS-V.pdf"), "%PDF in wrong folder")
  const markdown = "# Matematika\n\n## Bab 1: Satu\n**Teks bacaan:** |\n  Isi.\n\n## Bab 2: Dua\n**Teks bacaan:** |\n"
  writeFileSync(join(input.mdDir, "matematika-kelas-5.md"), markdown)

  const pdfPath = join(input.pdfDir, "Matematika-BS-KLS-V.pdf")
  expect(collectCurriculumList(input)[1]).toMatchObject({
    slug: "matematika-kelas-5",
    pdfPath,
    pdfExists: false,
    mdExists: true,
    extractable: true,
    readiness: "missing_pdf"
  })
  writeFileSync(pdfPath, "%PDF")
  const stats = collectCurriculumStats(input)
  expect(stats).toMatchObject([
    { readiness: "not_extractable", mdBytes: 0, babCount: 0 },
    {
      slug: "matematika-kelas-5",
      pdfExists: true,
      readiness: "ready",
      mdBytes: markdown.length,
      babCount: 2,
      teksBacaanCount: 2,
      sampleTeksBacaanCount: 0
    }
  ])
  expect(formatCurriculumStats(stats)).toContain(`matematika-kelas-5\tyes\tyes\t${markdown.length}\t2\t2\t0\tready`)
})

it("prefers a complete duplicate chapter over a longer incomplete one when merging", () => {
  const start = (num: number, text: string) =>
    `## Bab ${num}: Judul\n**Topik utama:** topik\n**Sub-konsep:**\n- konsep\n**Teks bacaan:** |\n  ${text}`
  const complete = (num: number) =>
    `${start(num, "bagian awal")}\n**Kosakata kunci:** kata\n**Kompetensi yang diuji:** kompetensi`
  const header = "# IPAS — Kelas 4 (Fase B, Kurikulum Merdeka)\n\n## Capaian Pembelajaran\n- Menyimak: ..."
  const merged = mergeBab([header, complete(1), complete(2), start(2, "bagian lanjutan ".repeat(40))].join("\n\n"))
  expect(merged).toBe(`${[header, complete(1), complete(2)].join("\n\n")}\n`)
  expect(() => mergeBab([header, complete(1), complete(3)].join("\n\n"))).toThrow("non-sequential")
  expect(() => mergeBab([header, start(1, "isi")].join("\n\n"))).toThrow("Bab 1: Kosakata kunci")
})

it.each([
  [25 * 1024 * 1024, 10, 6, [[1, 2], [2, 3], [3, 4], [4, 5], [5, 6]]],
  [undefined, 8, 4, [[1, 2], [2, 3], [3, 4]]]
])("splits PDF chunks before they exceed the byte budget %s", (maxBytesPerChunk, megabytes, count, expected) => {
  const ranges = planChunksFromPageSizes({
    ...(maxBytesPerChunk === undefined ? {} : { maxBytesPerChunk }),
    maxPagesPerChunk: 60,
    overlapPages: 1,
    pageSizes: Array.from({ length: count }, () => megabytes * 1024 * 1024)
  })
  expect(ranges.map((range) => [range.startPage, range.endPage])).toEqual(expected)
})

it("indexes corpus chunks per chapter once and rewrites only changed chapters", async () => {
  const app = createTestApp()
  const index = (markdown: string) => app.run(indexCorpusSubjectGrade("matematika", 5, markdown))
  const stored = () =>
    app.rows("SELECT id, doc_id, source, content, metadata, embedding FROM document_chunks ORDER BY rowid")
  const first = "# Matematika Kelas 5\n\n## Bab 1: Bilangan\nKonten bab satu.\n\n"
  const book = `${first}## Bab 2: Pecahan\nKonten bab dua.\n`

  expect(await index(book)).toEqual({ indexed: true, chunkCount: 3 })
  const rows = stored()
  expect(rows[1]).toMatchObject({ doc_id: "corpus:matematika:5", source: "corpus" })
  expect(rows.map((row) => JSON.parse(row.metadata).babHint)).toEqual(["Pembuka", "Bab 1: Bilangan", "Bab 2: Pecahan"])
  expect(rows.every((row) => JSON.parse(row.embedding).length > 0)).toBe(true)
  expect(await index(book)).toEqual({ indexed: false, chunkCount: 0 })

  expect(await index(book.replace("Konten bab dua.", "Sudah diubah."))).toEqual({ indexed: true, chunkCount: 1 })
  expect(stored().slice(0, 2)).toEqual(rows.slice(0, 2))
  expect(stored()[2].content).toBe("## Bab 2: Pecahan\nSudah diubah.")

  expect(await index(first)).toEqual({ indexed: true, chunkCount: 0 })
  expect(stored()).toEqual(rows.slice(0, 2))

  app.store.exec("UPDATE document_chunks SET metadata = '{}'")
  expect(await index(book)).toEqual({ indexed: true, chunkCount: 3 })
  expect(stored()).toHaveLength(3)
})
