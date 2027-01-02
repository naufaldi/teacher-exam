import type { ExamWithQuestions, ExportVariant } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { renderExamDocx } from "../export-docx.js"
import { renderExamHtml } from "../export-render.js"
import {
  CIRCLE,
  docxPart,
  drawings,
  makeExam,
  mcq,
  media,
  multi,
  paragraphs,
  PNG,
  SVG,
  trueFalse
} from "./export-fixtures.js"

const body = (exam: ExamWithQuestions, variant: ExportVariant = "soal") => {
  const html = renderExamHtml(exam, variant)
  return html.slice(html.indexOf("<body>"))
}
const docxXml = async (exam: ExamWithQuestions, variant: ExportVariant = "soal") =>
  docxPart(await renderExamDocx(exam, variant))
const docxText = async (exam: ExamWithQuestions, variant: ExportVariant = "soal") =>
  paragraphs(await docxXml(exam, variant)).join("\n")
const expectAll = (output: string, parts: ReadonlyArray<string | RegExp>) => {
  for (const part of parts) expect(output).toMatch(part)
}

const HEADER = [
  "Nama : ....",
  "No. Absen : ....",
  "Kelas : 5 SD",
  "Mata Pelajaran : Matematika",
  "Hari/Tanggal : 7 Desember 2026",
  "Waktu : 90 menit",
  "PETUNJUK PENGERJAAN:",
  "ULANGAN HARIAN Tahun Pelajaran 2026/2027"
]

const DISCUSSION = [
  "## 1. Menjumlahkan pecahan",
  "**Jawaban Benar: B**",
  "",
  "1. Samakan penyebut $a_1 * b_2 * c$.",
  "2. Jumlahkan **hasil $\\frac{3}{4}$** sekarang.",
  "",
  "**Penjelasan:**",
  "Baris pertama.",
  "",
  "Paragraf kedua dengan *penekanan* dan <script>alert(1)</script>.",
  "",
  "- A: terlalu kecil",
  "* C: terlalu besar",
  "",
  "$$",
  "x^2 + 1",
  "$$",
  "",
  "---"
].join("\n")

describe("soal sheet", () => {
  it("prints the header, instructions, stems, options and Benar/Salah statements in HTML", () => {
    const full = renderExamHtml(makeExam({ questions: [mcq, trueFalse, multi] }), "soal")
    const html = full.slice(full.indexOf("<body>"))
    expect(full).toMatch(/^<!DOCTYPE html>[\s\S]*<title>Ulangan — soal<\/title>/)
    expect(full).toMatch(/\.stem \{[^}]*white-space: pre-line/)
    expectAll(html.replaceAll(/<[^>]+>/g, ""), [...HEADER, "Materi : Pecahan · Desimal"])
    expectAll(html, [
      "<li>Berdoalah dulu.</li><li>Periksa kembali.</li>",
      `<span class="stem">${mcq.text}</span>`,
      `<div class="options"><p><span class="opt-letter">a.</span> <span>apel</span></p>`,
      `<p><span class="opt-letter">d.</span> <span>empat</span></p></div>`,
      `<table class="tf"><thead><tr><th>Pernyataan</th><th>B</th><th>S</th></tr></thead><tbody>` +
      `<tr><td>Matahari terbit di timur</td><td class="bs">○</td><td class="bs">○</td></tr>`,
      "<td>Air &lt; es &amp; salju</td>",
      /<td><span class="katex">[\s\S]*sama dengan setengah<\/td>/
    ])
    expect(html.match(/class="opt-letter"/g)).toHaveLength(8)
  })

  it("prints the same content in DOCX with options as plain lines", async () => {
    const xml = await docxXml(makeExam())
    expectAll(paragraphs(xml).join("\n"), [
      ...HEADER,
      "Materi : Pecahan · Desimal",
      "1. Berdoalah dulu.\n2. Periksa kembali.",
      `1. ${mcq.text}`,
      "a. apel\nb. jeruk\nc. mangga\nd. pisang",
      "Matahari terbit di timur"
    ])
    expect((xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? []).some((table) => table.includes("apel"))).toBe(false)
  })

  it("prints one letter when the choice text already carries it", async () => {
    const exam = makeExam({ questions: [{ ...mcq, options: { ...mcq.options, a: "a. kalimat penjelas" } }] })
    expect(body(exam)).toContain(`<span class="opt-letter">a.</span> <span>kalimat penjelas</span>`)
    expect(paragraphs(await docxXml(exam))).toContain("a. kalimat penjelas")
  })

  it("leaves blanks for missing header fields", async () => {
    const exam = makeExam({ academicYear: null, examDate: null, durationMinutes: null, topics: [], instructions: null })
    for (const output of [body(exam), await docxText(exam), body(exam, "lembar_jawaban")]) {
      expectAll(output, ["____/____", "Hari/Tanggal : ....", "Waktu : 60 menit"])
      expect(output).not.toMatch(/Materi|PETUNJUK/)
    }
  })

  it("escapes teacher-controlled strings", () => {
    const evil = `"<i>" & x`
    const exam = makeExam({
      title: evil,
      schoolName: evil,
      topics: [evil],
      instructions: evil,
      questions: [{ ...mcq, text: evil, topic: evil, options: { ...mcq.options, a: evil } }]
    })
    for (const variant of ["soal_lembar_jawaban", "kisi_kisi", "kartu_soal"] as const) {
      const html = renderExamHtml(exam, variant)
      expect(html).toContain("&quot;&lt;i&gt;&quot; &amp; x")
      expect(html).not.toContain("<i>")
    }
  })

  it("inlines figures and grayscale images", () => {
    const html = body(makeExam({ questions: [{ ...mcq, figure: CIRCLE, image: { source: "svg", svg: SVG } }] }))
    expectAll(html, [`<circle cx="126" cy="76" r="56"`, "filter:grayscale(1)", "<rect"])
  })
})

describe("school kop", () => {
  const logo = `data:image/png;base64,${PNG}`
  const withKop = (address: string, logoDataUrl: string | null) =>
    makeExam({ kop: { name: "SD Negeri 2 Menteng", address, logoDataUrl } })

  it("prints the name, address and logo", async () => {
    const exam = withKop("Jl. Melati No. 12", logo)
    expectAll(body(exam), ["SD Negeri 2 Menteng", "Jl. Melati No. 12", `<img class="logo" alt="" src="${logo}">`])
    const bytes = await renderExamDocx(exam, "soal")
    expect(paragraphs(docxPart(bytes)).slice(0, 3)).toEqual(["", "SD Negeri 2 Menteng", "Jl. Melati No. 12"])
    expect(media(bytes)).toEqual([expect.stringMatching(/\.png$/)])
  })

  it("omits a missing logo and a blank address", async () => {
    const plain = withKop("Jl. Melati No. 12", null)
    expect(body(plain)).toContain("Jl. Melati No. 12")
    expect(body(plain)).not.toContain("<img")
    expect(body(withKop("   ", null))).not.toContain(`class="address"`)
    const bytes = await renderExamDocx(plain, "soal")
    expect(paragraphs(docxPart(bytes)).slice(0, 2)).toEqual(["SD Negeri 2 Menteng", "Jl. Melati No. 12"])
    expect(drawings(bytes)).toBe(0)
  })
})

describe("pembahasan", () => {
  const exam = makeExam({ discussionMd: DISCUSSION })

  it("renders markdown in HTML, escaping markup and keeping math intact", () => {
    const html = body(exam, "pembahasan")
    expectAll(html, [
      "<h2>1. Menjumlahkan pecahan</h2>",
      "<p><strong>Jawaban Benar: B</strong></p>",
      /<ol><li>Samakan penyebut[\s\S]*<\/li><li>Jumlahkan[\s\S]*<\/li><\/ol>/,
      "<ul><li>A: terlalu kecil</li><li>C: terlalu besar</li></ul>",
      "<p><strong>Penjelasan:</strong><br>Baris pertama.</p>",
      "<em>penekanan</em>",
      "<hr>",
      "&lt;script&gt;alert(1)&lt;/script&gt;",
      `<annotation encoding="application/x-tex">a_1 * b_2 * c</annotation>`,
      /<strong>hasil <span class="katex">[\s\S]*?<\/strong>/,
      "katex-display"
    ])
    expect(html).not.toMatch(/##|\*\*|<script>/)
  })

  it("renders markdown in DOCX", async () => {
    const xml = await docxXml(exam, "pembahasan")
    const lines = paragraphs(xml)
    expect(lines).toEqual(expect.arrayContaining([
      "1. Menjumlahkan pecahan",
      "Penjelasan:\nBaris pertama.",
      "2. Jumlahkan hasil 3/4 sekarang.",
      "• A: terlalu kecil",
      "Paragraf kedua dengan penekanan dan &lt;script&gt;alert(1)&lt;/script&gt;.",
      "x² + 1"
    ]))
    expect(lines.join("\n")).not.toMatch(/##|\*\*|---/)
    expectAll(xml, [
      /<w:pStyle w:val="Heading2"\/>[\s\S]*?Menjumlahkan pecahan/,
      /<w:b\/>(?:(?!<\/w:r>).)*Jawaban Benar/
    ])
  })

  it("says when no pembahasan exists", async () => {
    for (const output of [body(makeExam(), "pembahasan"), await docxText(makeExam(), "pembahasan")]) {
      expectAll(output, ["PEMBAHASAN", "Pembahasan belum dibuat untuk ujian ini."])
    }
  })
})

describe("teacher variants", () => {
  const exam = makeExam({ questions: [mcq, trueFalse, multi] })

  it("lists answers, points per question and the total in the answer key", async () => {
    for (
      const output of [
        body(exam, "kunci").replaceAll(/<\/?strong>/g, "").replaceAll(/<[^>]+>/g, "\n"),
        await docxText(exam, "kunci")
      ]
    ) {
      expectAll(output.replaceAll(/\n+/g, " "), [
        "KUNCI JAWABAN",
        "1. B",
        "2. B, S, B",
        "3. A, C",
        "Setiap jawaban benar bernilai 100/3 poin.",
        "Total: 100 poin"
      ])
    }
  })

  it.each<[ExportVariant, Array<string>]>([
    ["kisi_kisi", ["KISI-KISI", "Pilihan ganda kompleks", "mudah", "Pecahan"]],
    ["kartu_soal", ["KARTU SOAL", "B, S, B", "A, C"]]
  ])("%s has one row per question", async (variant, cells) => {
    const html = body(exam, variant)
    expectAll(html, [...cells, "Matematika — Kelas 5 SD", "Pilih dua jawaban."])
    expect(html.match(/<tr>/g)).toHaveLength(4)
    const xml = await docxXml(exam, variant)
    expectAll(paragraphs(xml).join("\n"), [...cells, "Matematika — Kelas 5 SD", "Pilih dua jawaban."])
    expect(xml.match(/<w:tr[\s>]/g)).toHaveLength(4)
  })

  it("adds stored curriculum codes to the DOCX kisi-kisi", async () => {
    const coded = { ...mcq, cp: "CP-5.1" }
    expect(paragraphs(await docxXml(makeExam({ questions: [coded] }), "kisi_kisi"))).toEqual(
      expect.arrayContaining(["CP", "CP-5.1"])
    )
  })

  it.each(["soal", "kisi_kisi", "kartu_soal"] as const)("renders math in %s", async (variant) => {
    const text = "$\\frac{1}{4} + 2\\frac{1}{2}$, $3 \\times 4 \\div 2$, $x^2$, $5 \\text{ cm}^3$, " +
      "$\\sqrt{16}$, $90^\\circ$, $a \\leq b$, $1{,}5$"
    const math = makeExam({ questions: [{ ...mcq, text }] })
    expect(body(math, variant)).toContain(`class="katex"`)
    expect(await docxText(math, variant)).toContain("1/4 + 2 1/2, 3 × 4 ÷ 2, x², 5 cm³, √16, 90°, a ≤ b, 1,5")
  })
})

describe("student variants", () => {
  const exam = makeExam({ questions: [mcq, trueFalse, multi], discussionMd: "RAHASIA PEMBAHASAN" })
  const flipped = makeExam({
    questions: [
      { ...mcq, correct: "d" },
      { ...trueFalse, statements: trueFalse.statements.map((s) => ({ ...s, answer: !s.answer })) },
      { ...multi, correct: ["b", "d"] }
    ]
  })

  it("renders a lembar jawaban with answer choices and signature lines", async () => {
    const html = body(exam, "lembar_jawaban")
    expectAll(html, ["LEMBAR JAWABAN", "Nama :", "Tanda Tangan Siswa"])
    expect(html.match(/<span class="bubble">[A-D]<\/span>/g)).toHaveLength(8)
    expect(html.match(/<td class="bs">/g)).toHaveLength(6)
    const text = await docxText(exam, "lembar_jawaban")
    expectAll(text, [
      "LEMBAR JAWABAN",
      "No. Absen :",
      "1.   ( A )   ( B )   ( C )   ( D )",
      "2.3   ( B )   ( S )",
      "Tanda Tangan Guru",
      "Nilai: ________ / 100"
    ])
    expect(html + text).not.toContain("Bacalah pantun")
  })

  it("puts the questions before the lembar jawaban in the combined file", async () => {
    expect(body(exam, "soal_lembar_jawaban")).toMatch(
      /Bacalah pantun[\s\S]*<section class="paper page-break">[\s\S]*LEMBAR JAWABAN/
    )
    expect(await docxXml(exam, "soal_lembar_jawaban")).toMatch(
      /Bacalah pantun[\s\S]*<w:pageBreakBefore\/>[\s\S]*LEMBAR JAWABAN/
    )
  })

  it.each(["soal", "lembar_jawaban", "soal_lembar_jawaban"] as const)(
    "%s never depends on or contains the answer key",
    async (variant) => {
      const stable = async (source: ExamWithQuestions) =>
        (await docxXml(source, variant)).replaceAll(/r:id="[^"]+"/g, "")
      const html = renderExamHtml(exam, variant)
      const xml = await stable(exam)
      expect(html).toBe(renderExamHtml(flipped, variant))
      expect(xml).toBe(await stable(flipped))
      expect(body(exam, variant) + xml).not.toMatch(/kunci|RAHASIA|bernilai/i)
    }
  )
})

it.each<[ExportVariant, string]>([["soal", "Bacalah pantun"], ["kisi_kisi", "KISI-KISI"], [
  "kartu_soal",
  "KARTU SOAL"
]])(
  "ends %s with the linked sheet credit",
  async (variant, marker) => {
    const url = "https://ujian-sekolah.naufaldi.com"
    const credit = "Dibuat dengan Ujian Sekolah"
    expect(body(makeExam(), variant)).toMatch(
      new RegExp(`${marker}[\\s\\S]*<a href="${url}">${credit}</a>[\\s\\S]*</body>`)
    )
    const bytes = await renderExamDocx(makeExam(), variant)
    expect(docxPart(bytes)).toMatch(new RegExp(`${marker}[\\s\\S]*${credit}`))
    expect(docxPart(bytes, "word/_rels/document.xml.rels")).toContain(url)
  }
)
