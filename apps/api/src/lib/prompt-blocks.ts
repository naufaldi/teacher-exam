/** GPT-5.4-style modular prompt sections (provider-agnostic). */
import { phaseForGrade } from "@teacher-exam/shared"
import { isGrade } from "./phase-prompt.js"

/** Where a prompt's source material comes from; `topic` means only topic names are available. */
export type GroundingMode = "default" | "pdf_guru" | "combine" | "topic"

export function joinPromptSections(
  sections: ReadonlyArray<string | ReadonlyArray<string> | undefined>
): string {
  const lines: Array<string> = []
  for (const section of sections) {
    if (section === undefined || section === "") continue
    if (typeof section === "string") {
      lines.push(section)
      continue
    }
    for (const line of section) {
      if (line !== "") lines.push(line)
    }
  }
  return lines.join("\n")
}

export function roleBlock(text: string): string {
  return `# Peran\n${text}`
}

export function goalBlock(text: string): string {
  return `# Tujuan\n${text}`
}

export function successCriteriaBlock(lines: ReadonlyArray<string>): string {
  return `# Kriteria keberhasilan\n${lines.map((line) => `- ${line}`).join("\n")}`
}

export function groundingBlock(mode: GroundingMode = "default"): string {
  if (mode === "pdf_guru") {
    return [
      "# Grounding",
      "- PDF materi guru (kutipan di bawah atau lampiran) adalah sumber utama soal.",
      "- Jangan mengutip Capaian Pembelajaran resmi yang tidak ada di PDF."
    ].join("\n")
  }
  if (mode === "topic") {
    return [
      "# Grounding",
      "- Materi sumber tidak tersedia. Berpeganglah pada topik di bawah dan pengetahuan umum yang sesuai kelas.",
      "- Jangan mengutip Capaian Pembelajaran resmi."
    ].join("\n")
  }
  return [
    "# Grounding",
    "- Korpus Buku Siswa di bawah adalah sumber otoritatif untuk bab, kompetensi, dan sub-konsep.",
    "- Basis klaim hanya dari korpus dan parameter user — jangan mengarang kompetensi di luar korpus.",
    "- Jika bukti kurikulum tidak cukup, tetap buat soal yang selaras dengan topik dan tingkat kelas."
  ].join("\n")
}

/** Grounding rules plus the material block that matches `mode`. */
export function groundingSections(mode: GroundingMode, material: string, grade: number): Array<string> {
  const text = material.trim()
  if (mode === "topic") return [groundingBlock(mode), `Topik: ${text}`]
  if (mode === "pdf_guru") {
    return [groundingBlock(mode), authorityOrderBlock(mode), ...(text !== "" ? [pdfMaterialBlock(text)] : [])]
  }
  return [groundingBlock(mode), authorityOrderBlock(mode), ...(text !== "" ? [corpusBlock(material, grade)] : [])]
}

/** General item-writing rules shared by generation and replacement. */
export function itemWritingBlock(): string {
  return [
    "# Kaidah penulisan soal",
    "- Setiap soal menguji satu gagasan dan dapat dijawab dari stem serta materi yang diberikan.",
    "- Pada mcq_single hanya ada satu kunci yang dapat dipertanggungjawabkan; periksa ulang kunci sebelum menulis.",
    "- Pengecoh masuk akal, berasal dari kesalahan umum siswa, berbeda satu sama lain, dan panjangnya mirip kunci.",
    "- Hindari opsi \"semua benar\" atau \"semua salah\" dan hindari kalimat negatif ganda.",
    "- Sebarkan posisi kunci jawaban secara merata di a, b, c, dan d; campur pernyataan B dan S.",
    "- Jangan mengulang soal atau konteks yang sama dengan sedikit perubahan kata."
  ].join("\n")
}

const READING_TEXT_HEADER = /^\*\*Teks bacaan:\*\* \|\s*$/
const READING_TEXT_INDENT = "  "
const TEACHER_PDF_MARKER = "--- Materi PDF Guru ---"

/**
 * Drops the 2-space block-scalar indent under `**Teks bacaan:** |` before the corpus
 * enters the prompt. Words, line breaks, trailing spaces and relative indentation are
 * kept, and teacher PDF text after the combine-mode marker is passed through verbatim.
 */
function compactCorpusForPrompt(curriculumText: string): string {
  const lines = curriculumText.split("\n")
  let inReadingText = false
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ""
    if (line === TEACHER_PDF_MARKER) break
    if (READING_TEXT_HEADER.test(line)) {
      inReadingText = true
      continue
    }
    if (!inReadingText || line === "") continue
    if (line.startsWith(READING_TEXT_INDENT)) {
      lines[index] = line.slice(READING_TEXT_INDENT.length)
    } else {
      inReadingText = false
    }
  }
  return lines.join("\n")
}

export function corpusBlock(curriculumText: string, grade?: number): string {
  const phase = grade !== undefined && isGrade(grade) ? `, Fase ${phaseForGrade(grade)}` : ""
  return [
    `--- KORPUS BUKU SISWA (Kurikulum Merdeka${phase}) ---`,
    compactCorpusForPrompt(curriculumText),
    "--- AKHIR KORPUS ---"
  ].join("\n")
}

export function pdfMaterialBlock(material: string): string {
  return [
    "--- KUTIPAN PDF MATERI GURU ---",
    material,
    "--- AKHIR KUTIPAN PDF ---"
  ].join("\n")
}

export function authorityOrderBlock(sourceMode: "default" | "pdf_guru" | "combine" = "default"): string {
  if (sourceMode === "pdf_guru") {
    return [
      "Authority order:",
      "  1. PDF materi guru (kutipan di bawah atau lampiran) = sumber utama soal.",
      "  2. Parameter topik bebas guru menentukan fokus materi."
    ].join("\n")
  }
  if (sourceMode === "combine") {
    return [
      "Authority order:",
      "  1. Korpus Buku Siswa di bawah = baseline kurikulum (otoritatif untuk kompetensi, daftar bab, sub-konsep).",
      "  2. PDF materi guru (bagian Materi PDF Guru di korpus atau lampiran) = konteks tambahan — bukan pengganti korpus."
    ].join("\n")
  }
  return [
    "Authority order:",
    "  1. Korpus Buku Siswa di bawah = baseline kurikulum (otoritatif untuk kompetensi, daftar bab, sub-konsep, teks bacaan, dan kosakata).",
    "  2. Parameter topik dan konteks guru menentukan fokus soal — bukan pengganti korpus."
  ].join("\n")
}

export function structuredJsonOutputBlock(key: "questions" | "items" = "questions"): string {
  return [
    "# Kontrak output JSON",
    `- Jawab HANYA dengan objek JSON yang valid berbentuk { "${key}": [ ... ] } — tanpa prosa, tanpa pembungkus markdown.`,
    "- Semua nilai string WAJIB memakai tanda kutip ganda valid JSON.",
    "- Sebelum mengirim, pastikan JSON dapat di-parse dan memenuhi skema di bagian Output.",
    "- Setelah JSON final valid, jangan tulis apa pun lagi."
  ].join("\n")
}

export function completenessBlock(expectedCount: number, itemLabel: string): string {
  return [
    "# Kelengkapan",
    `- Tugas belum selesai sampai semua ${expectedCount} ${itemLabel} tercakup.`,
    "- Jangan lewati nomor; ikuti urutan nomor dari kecil ke besar.",
    "- Satu entri output per nomor input."
  ].join("\n")
}

export function verificationBlock(lines: ReadonlyArray<string>): string {
  const numbered = lines.map((line, index) => `${index + 1}. ${line}`).join("\n")
  return `# Verifikasi (internal — jangan tampilkan)\nSebelum mengirim output final:\n${numbered}`
}

export function stopRulesBlock(lines: ReadonlyArray<string>): string {
  return `# Aturan berhenti\n${lines.map((line) => `- ${line}`).join("\n")}`
}

export function personalityBlock(text: string): string {
  return `# Personality\n${text}`
}

export function formattingBlock(lines: ReadonlyArray<string>): string {
  return `# Format\n${lines.map((line) => `- ${line}`).join("\n")}`
}

export function outputBlock(lines: ReadonlyArray<string>): string {
  return ["# Output", ...lines].join("\n")
}
