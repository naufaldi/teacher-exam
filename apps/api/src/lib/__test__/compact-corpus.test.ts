import { describe, expect, it } from "vitest"
import { CURRICULUM_CORPUS } from "../../curriculum/corpus.js"
import { corpusBlock } from "../prompt-blocks.js"
import { buildExamPrompt, buildRegeneratePrompt } from "../prompt.js"

const CORPUS_START = "--- KORPUS BUKU SISWA (Kurikulum Merdeka) ---\n"
const CORPUS_END = "\n--- AKHIR KORPUS ---"

function corpusBody(block: string): string {
  const start = block.indexOf(CORPUS_START)
  const end = block.indexOf(CORPUS_END)
  return block.slice(start + CORPUS_START.length, end)
}

const words = (text: string): Array<string> => text.split(/\s+/).filter((word) => word !== "")

describe("corpus prompt formatting", () => {
  it("drops the block-scalar indent of reading text and keeps relative indentation", () => {
    const source = [
      "## Bab 1: Bilangan",
      "**Teks bacaan:** |",
      "  Paragraf pertama.  ",
      "",
      "  1. Langkah satu",
      "    lanjutan langkah satu",
      "  | a | b |",
      "  $\\frac{1}{2}$",
      "**Kosakata kunci:** bilangan, nilai tempat"
    ].join("\n")

    expect(corpusBody(corpusBlock(source))).toBe([
      "## Bab 1: Bilangan",
      "**Teks bacaan:** |",
      "Paragraf pertama.  ",
      "",
      "1. Langkah satu",
      "  lanjutan langkah satu",
      "| a | b |",
      "$\\frac{1}{2}$",
      "**Kosakata kunci:** bilangan, nilai tempat"
    ].join("\n"))
  })

  it("leaves indented lines outside a reading-text block untouched", () => {
    const source = [
      "**Sub-konsep:**",
      "- daftar",
      "  - sub-daftar",
      "**Teks bacaan:** |",
      "  Isi bacaan",
      "**Kosakata kunci:** a",
      "  indentasi di luar blok"
    ].join("\n")

    expect(corpusBody(corpusBlock(source))).toBe([
      "**Sub-konsep:**",
      "- daftar",
      "  - sub-daftar",
      "**Teks bacaan:** |",
      "Isi bacaan",
      "**Kosakata kunci:** a",
      "  indentasi di luar blok"
    ].join("\n"))
  })

  it("keeps teacher PDF text in combine mode byte-identical", () => {
    const pdfText = [
      "[Halaman 3]",
      "**Teks bacaan:** |",
      "  Baris PDF yang terindentasi",
      "    kode atau tabel PDF  "
    ].join("\n")
    const source = [
      "**Teks bacaan:** |",
      "  Isi korpus",
      "",
      "--- Materi PDF Guru ---",
      "",
      pdfText
    ].join("\n")

    const body = corpusBody(corpusBlock(source))

    expect(body.startsWith("**Teks bacaan:** |\nIsi korpus\n\n--- Materi PDF Guru ---\n\n")).toBe(true)
    expect(body.endsWith(pdfText)).toBe(true)
  })

  it("preserves every word and line of each bundled corpus file", () => {
    const files = Object.entries(CURRICULUM_CORPUS)
    expect(files.length).toBeGreaterThanOrEqual(24)
    for (const [file, markdown] of files) {
      const body = corpusBody(corpusBlock(markdown))
      expect(words(body), file).toEqual(words(markdown))
      expect(body.split("\n").length, file).toBe(markdown.split("\n").length)
      expect(body.length, file).toBeLessThan(markdown.length)
    }
  })
})

describe("parameter JSON in the user message", () => {
  it("sends exam parameters as compact JSON with the same fields", () => {
    const { user } = buildExamPrompt({
      examType: "formatif",
      difficulty: "campuran",
      examSubject: "matematika",
      subjectLabel: "Matematika",
      grade: 5,
      topics: ["Bab 1: Bilangan"],
      totalSoal: 20,
      curriculumText: "# Matematika",
      classContext: "Kelas pagi\n  baris kedua"
    })

    const json = user.slice(user.indexOf("{"))
    expect(json).not.toContain("\n")
    expect(JSON.parse(json)).toEqual({
      kelas: 5,
      mata_pelajaran: "Matematika",
      topik: "Bab 1: Bilangan",
      jenis_lembar: "formatif",
      jumlah_soal: 20,
      distribusi_kesulitan: expect.any(Object),
      level_kognitif: expect.any(Array),
      composition_soal: { mcq_single: 20, mcq_multi: 0, true_false: 0 },
      konteks_guru: "Kelas pagi\n  baris kedua"
    })
  })

  it("sends regenerate parameters as compact JSON", () => {
    const { user } = buildRegeneratePrompt({
      grade: 5,
      subjectLabel: "Matematika",
      topic: "Pecahan",
      difficulty: "sedang",
      siblingTexts: ["Soal lama"]
    })

    expect(user).toBe(
      "{\"kelas\":5,\"mata_pelajaran\":\"Matematika\",\"topik\":\"Pecahan\",\"kesulitan\":\"sedang\",\"jenis_soal\":\"mcq_single\",\"hindari_soal_mirip\":[\"Soal lama\"]}"
    )
  })
})
