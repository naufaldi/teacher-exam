import {
  brandExamId,
  brandUserId,
  type ExamWithQuestions,
  type McqMultiQuestion,
  type McqSingleQuestion,
  type SchoolKop,
  type TrueFalseQuestion
} from "@teacher-exam/shared"
import { inflateRawSync } from "node:zlib"

const NOW = "2026-01-01T00:00:00.000Z"

export const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAP0lEQVR4AezSsQkAAAgDweD+o7mTDvFNihcsA3JmNrnmnZSPB9IHKaggFaB5O6ggFaB5O6ggFaB5O6ggFaD5BwAA//+ZX0tAAAAABklEQVQDAMVYR+H9awF+AAAAAElFTkSuQmCC"
export const JPEG =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////2wBDAVVaWnhpeOuCguv/////////////////////////////////////////////////////////////////////////wAARCAAUACgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAIE/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AgAhqAAAAAAAAAAf/2Q=="
export const WEBP = "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIgP4HAA=="
export const SVG =
  `<svg viewBox="0 0 100 50"><rect width=100 height="50" fill="#336699"/><text x="5" y="20">a&nbsp;b</text></svg>`
export const CIRCLE = { type: "circle", radius: 7 } as const

const base = {
  id: "q-1" as never,
  examId: brandExamId("exam-1"),
  number: 1,
  text: "Bacalah pantun berikut!\nJalan-jalan ke kota Blitar",
  topic: "Pecahan",
  difficulty: "mudah",
  status: "accepted" as const,
  validationStatus: null,
  validationReason: null,
  createdAt: NOW
}

export const mcq: McqSingleQuestion = {
  ...base,
  _tag: "mcq_single",
  options: { a: "apel", b: "jeruk", c: "mangga", d: "pisang" },
  correct: "b"
}

export const trueFalse: TrueFalseQuestion = {
  ...base,
  id: "q-2" as never,
  number: 2,
  _tag: "true_false",
  text: "Tentukan benar atau salah.",
  statements: [
    { text: "Matahari terbit di timur", answer: true },
    { text: "Air < es & salju", answer: false },
    { text: "$\\frac{1}{2}$ sama dengan setengah", answer: true }
  ]
}

export const multi: McqMultiQuestion = {
  ...mcq,
  id: "q-3" as never,
  number: 3,
  _tag: "mcq_multi",
  text: "Pilih dua jawaban.",
  options: { a: "satu", b: "dua", c: "tiga", d: "empat" },
  correct: ["a", "c"]
}

/** Builds a finalized exam; `kop` is the school header the export handler attaches. */
export function makeExam(overrides: Partial<ExamWithQuestions> & { kop?: SchoolKop } = {}): ExamWithQuestions {
  return {
    id: brandExamId("exam-1"),
    userId: brandUserId("user-1"),
    title: "Ulangan",
    subject: "matematika",
    subjectLabel: null,
    grade: 5,
    difficulty: "sedang",
    topics: ["Pecahan", "Desimal"],
    reviewMode: "fast",
    status: "final",
    schoolName: "SD Nusantara",
    academicYear: "2026/2027",
    semester: null,
    examType: "formatif",
    examDate: "2026-12-07",
    durationMinutes: 90,
    instructions: "Berdoalah dulu.\n\nPeriksa kembali.",
    classContext: null,
    discussionMd: null,
    createdAt: NOW,
    updatedAt: NOW,
    questions: [mcq, trueFalse],
    ...overrides
  }
}

/** Reads every part of a DOCX archive. */
export function zipEntries(bytes: Uint8Array): Map<string, Buffer> {
  const buf = Buffer.from(bytes)
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8)
    const size = buf.readUInt32LE(offset + 18)
    const nameEnd = offset + 30 + buf.readUInt16LE(offset + 26)
    const start = nameEnd + buf.readUInt16LE(offset + 28)
    const data = buf.subarray(start, start + size)
    entries.set(buf.subarray(offset + 30, nameEnd).toString("utf8"), method === 0 ? data : inflateRawSync(data))
    offset = start + size
  }
  return entries
}

export const docxPart = (bytes: Uint8Array, name = "word/document.xml") => zipEntries(bytes).get(name)?.toString() ?? ""

export const media = (bytes: Uint8Array) => [...zipEntries(bytes).keys()].filter((n) => /word\/media\/.+/.test(n))

export const drawings = (bytes: Uint8Array) => docxPart(bytes).match(/<w:drawing>/g)?.length ?? 0

/** Text of each DOCX paragraph, keeping line breaks. */
export const paragraphs = (xml: string): Array<string> =>
  (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []).map((p) =>
    p.replaceAll("\n", " ").replaceAll(/<w:br\/>/g, "\n").replaceAll(/<[^>]+>/g, "")
  )

/** Page HTML a browser returns after rasterizing `count` images. */
export const rasterOutput = (count: number) =>
  `<html><body><div id="raster-done">${`<output>${PNG}</output>`.repeat(count)}</div></body></html>`
