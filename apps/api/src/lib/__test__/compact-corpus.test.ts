import { expect, it } from "vitest"
import { CURRICULUM_CORPUS } from "../../curriculum/corpus.js"
import { corpusBlock } from "../prompt-blocks.js"
import { buildExamPrompt, buildRegeneratePrompt } from "../prompt.js"

const CORPUS_START = "--- KORPUS BUKU SISWA (Kurikulum Merdeka) ---\n"
const CORPUS_END = "\n--- AKHIR KORPUS ---"

function corpusBody(text: string): string {
  const block = corpusBlock(text)
  return block.slice(block.indexOf(CORPUS_START) + CORPUS_START.length, block.indexOf(CORPUS_END))
}

const words = (text: string): Array<string> => text.split(/\s+/).filter((word) => word !== "")

it("drops the block indent of reading text only, keeping relative indentation and teacher PDF text", () => {
  const before = "## Bab 1: Bilangan\n**Sub-konsep:**\n- daftar\n  - sub-daftar\n**Teks bacaan:** |\n"
  const reading = "Paragraf pertama.  \n\n1. Langkah satu\n  lanjutan\n| a | b |\n$\\frac{1}{2}$"
  const after = "\n**Kosakata kunci:** bilangan\n  di luar blok\n\n--- Materi PDF Guru ---\n\n" +
    "[Halaman 3]\n**Teks bacaan:** |\n  Baris PDF\n    kode atau tabel PDF  "
  const indented = reading.replace(/^(?=.)/gm, "  ")
  expect(corpusBody(before + indented + after)).toBe(before + reading + after)
})

it("preserves every word and line of each bundled corpus file", () => {
  const files = Object.entries(CURRICULUM_CORPUS)
  expect(files.length).toBeGreaterThanOrEqual(24)
  for (const [file, markdown] of files) {
    const body = corpusBody(markdown)
    expect(words(body), file).toEqual(words(markdown))
    expect(body.split("\n").length, file).toBe(markdown.split("\n").length)
    expect(body.length, file).toBeLessThan(markdown.length)
  }
})

it("sends exam and regenerate parameters as compact JSON", () => {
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

  const regenerate = buildRegeneratePrompt({
    grade: 5,
    subjectLabel: "Matematika",
    topic: "Pecahan",
    difficulty: "sedang",
    siblingTexts: ["Soal lama"]
  })
  expect(regenerate.user).toBe(
    "{\"kelas\":5,\"mata_pelajaran\":\"Matematika\",\"topik\":\"Pecahan\",\"kesulitan\":\"sedang\",\"jenis_soal\":\"mcq_single\",\"hindari_soal_mirip\":[\"Soal lama\"]}"
  )
})
