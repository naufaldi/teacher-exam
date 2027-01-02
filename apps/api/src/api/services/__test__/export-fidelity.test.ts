import {
  brandExamId,
  brandUserId,
  type ExamWithQuestions,
  type ExportVariant,
  type Question
} from "@teacher-exam/shared"
import { Effect, type Layer } from "effect"
import { inflateRawSync } from "node:zlib"
import { chromium } from "playwright"
import { afterEach, describe, expect, it } from "vitest"
import { setWorkerBrowserRun } from "../export-browser-run.js"
import { renderExamDocx } from "../export-docx.js"
import { renderExamHtml } from "../export-render.js"
import { type BrowserHandle, ExportService, ExportServiceLive, makeExportServiceLive } from "../export-service.js"

const NOW = "2026-01-01T00:00:00.000Z"
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAP0lEQVR4AezSsQkAAAgDweD+o7mTDvFNihcsA3JmNrnmnZSPB9IHKaggFaB5O6ggFaB5O6ggFaB5O6ggFaD5BwAA//+ZX0tAAAAABklEQVQDAMVYR+H9awF+AAAAAElFTkSuQmCC"
const JPEG =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////2wBDAVVaWnhpeOuCguv/////////////////////////////////////////////////////////////////////////wAARCAAUACgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAIE/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AgAhqAAAAAAAAAAf/2Q=="
const WEBP = "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIgP4HAA=="
const SVG =
  `<svg viewBox="0 0 100 50"><rect width=100 height="50" fill="#336699"/><text x="5" y="20">a&nbsp;b</text></svg>`

const base = {
  id: "q-1" as never,
  examId: brandExamId("exam-1"),
  number: 1,
  text: "Bacalah pantun berikut!\nJalan-jalan ke kota Blitar\nJangan lupa membeli sukun",
  topic: "Pecahan",
  difficulty: "mudah",
  status: "accepted" as const,
  validationStatus: null,
  validationReason: null,
  createdAt: NOW
}

const mcq: Question = {
  ...base,
  _tag: "mcq_single",
  options: { a: "apel", b: "jeruk", c: "mangga", d: "pisang" },
  correct: "b"
}

const trueFalse: Question = {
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

function makeExam(overrides: Partial<ExamWithQuestions> = {}): ExamWithQuestions {
  return {
    id: brandExamId("exam-1"),
    userId: brandUserId("user-1"),
    title: "Ulangan",
    subject: "matematika",
    grade: 5,
    difficulty: "sedang",
    topics: ["Pecahan", "Desimal"],
    reviewMode: "fast",
    status: "final",
    schoolName: "SD Nusantara",
    academicYear: "2026/2027",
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

function zipEntries(bytes: Uint8Array): Map<string, Buffer> {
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

function documentXml(bytes: Uint8Array): string {
  return zipEntries(bytes).get("word/document.xml")?.toString("utf8") ?? ""
}

function media(bytes: Uint8Array): Array<string> {
  return [...zipEntries(bytes).keys()].filter((name) => /word\/media\/.+/.test(name))
}

function drawings(bytes: Uint8Array): number {
  return documentXml(bytes).match(/<w:drawing>/g)?.length ?? 0
}

function paragraphs(xml: string): Array<string> {
  return (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []).map((p) =>
    p.replaceAll("\n", " ").replaceAll(/<w:br\/>/g, "\n").replaceAll(/<w:tab\/>/g, "\t").replaceAll(/<[^>]+>/g, "")
  )
}

async function docxXml(exam: ExamWithQuestions, variant: ExportVariant = "soal"): Promise<string> {
  return documentXml(await renderExamDocx(exam, variant))
}

function body(html: string): string {
  return html.slice(html.indexOf("<body>"))
}

function serviceDocx(layer: Layer.Layer<ExportService>, exam: ExamWithQuestions, variant: ExportVariant = "soal") {
  return Effect.runPromise(
    Effect.gen(function*() {
      const service = yield* ExportService
      return yield* service.exportExamDocx(exam, { variant })
    }).pipe(Effect.provide(layer))
  )
}

function rasterOutput(count: number): string {
  return `<html><body><div id="raster-done">${`<output>${PNG}</output>`.repeat(count)}</div></body></html>`
}

const DISCUSSION = [
  "## 1. Menjumlahkan pecahan",
  "**Jawaban Benar: B**",
  "",
  "**Langkah:**",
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

afterEach(() => setWorkerBrowserRun(undefined))

describe("PDF fidelity", () => {
  it("prints every Benar/Salah statement beside its B and S choices", () => {
    const html = body(renderExamHtml(makeExam(), "soal"))
    expect(html).toContain("<tr><td>Matahari terbit di timur</td><td class=\"bs\">○</td><td class=\"bs\">○</td></tr>")
    expect(html).toContain("<td>Air &lt; es &amp; salju</td>")
    expect(html).toMatch(/<td><span class="katex">[\s\S]*sama dengan setengah<\/td>/)
  })

  it("keeps line breaks in question stems", () => {
    const html = renderExamHtml(makeExam(), "soal")
    expect(html).toMatch(/\.stem \{[^}]*white-space: pre-line/)
    expect(body(html)).toContain("<span class=\"stem\">Bacalah pantun berikut!\nJalan-jalan")
  })

  it("renders pembahasan markdown as HTML", () => {
    const html = body(renderExamHtml(makeExam({ discussionMd: DISCUSSION }), "pembahasan"))
    expect(html).toContain("<h2>1. Menjumlahkan pecahan</h2>")
    expect(html).toContain("<p><strong>Jawaban Benar: B</strong></p>")
    expect(html).toMatch(/<ol><li>Samakan penyebut[\s\S]*<\/li><li>Jumlahkan[\s\S]*<\/li><\/ol>/)
    expect(html).toContain("<ul><li>A: terlalu kecil</li><li>C: terlalu besar</li></ul>")
    expect(html).toContain("<p><strong>Penjelasan:</strong><br>Baris pertama.</p>")
    expect(html).toContain("<em>penekanan</em>")
    expect(html).toContain("<hr>")
    expect(html).not.toMatch(/##|\*\*/)
  })

  it("escapes HTML and keeps math intact inside markdown", () => {
    const html = body(renderExamHtml(makeExam({ discussionMd: DISCUSSION }), "pembahasan"))
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).toContain("<annotation encoding=\"application/x-tex\">a_1 * b_2 * c</annotation>")
    expect(html).toMatch(/<strong>hasil <span class="katex">[\s\S]*?<\/strong>/)
    expect(html).toContain("katex-display")
  })

  it("adds points per question and the total to the answer key", () => {
    const html = body(renderExamHtml(makeExam(), "kunci")).replaceAll(/<[^>]+>/g, "")
    expect(html).toContain("Setiap jawaban benar bernilai 50 poin.")
    expect(html).toContain("Total: 100 poin")
  })

  it("renders math in kisi-kisi and kartu soal", () => {
    const exam = makeExam({ questions: [{ ...mcq, text: "Hitung $\\frac{1}{4}$" }] })
    for (const variant of ["kisi_kisi", "kartu_soal"] as const) {
      expect(body(renderExamHtml(exam, variant))).toContain("class=\"katex\"")
    }
  })
})

describe("DOCX fidelity", () => {
  it("keeps line breaks in question stems", async () => {
    expect(paragraphs(await docxXml(makeExam()))).toContain(`1. ${mcq.text}`)
  })

  it("includes the header fields and instructions", async () => {
    const text = paragraphs(await docxXml(makeExam())).join("\n")
    expect(text).toContain("Nama : ....")
    expect(text).toContain("No. Absen : ....")
    expect(text).toContain("Kelas : 5 SD")
    expect(text).toContain("Mata Pelajaran : Matematika")
    expect(text).toContain("Hari/Tanggal : 7 Desember 2026")
    expect(text).toContain("Waktu : 90 menit")
    expect(text).toContain("Materi : Pecahan · Desimal")
    expect(text).toContain("PETUNJUK PENGERJAAN:")
    expect(text).toContain("1. Berdoalah dulu.\n2. Periksa kembali.")
  })

  it("lays out options as plain lines", async () => {
    const xml = await docxXml(makeExam({ questions: [mcq], instructions: null }))
    expect(paragraphs(xml)).toEqual(expect.arrayContaining(["a. apel", "b. jeruk", "c. mangga", "d. pisang"]))
    const tables = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? []
    expect(tables.some((table) => table.includes("apel"))).toBe(false)
  })

  it.each(["soal", "kisi_kisi", "kartu_soal"] as const)("writes readable math in %s", async (variant) => {
    const text = "$\\frac{1}{4} + 2\\frac{1}{2}$, $3 \\times 4 \\div 2$, $x^2$, $5 \\text{ cm}^3$, " +
      "$\\sqrt{16}$, $90^\\circ$, $a \\leq b$, $1{,}5$"
    const lines = paragraphs(await docxXml(makeExam({ questions: [{ ...mcq, text }] }), variant)).join("\n")
    expect(lines).toContain("1/4 + 2 1/2, 3 × 4 ÷ 2, x², 5 cm³, √16, 90°, a ≤ b, 1,5")
  })

  it("renders pembahasan markdown with headings, lists, bold and paragraphs", async () => {
    const xml = await docxXml(makeExam({ discussionMd: DISCUSSION }), "pembahasan")
    const lines = paragraphs(xml)
    expect(lines).toContain("1. Menjumlahkan pecahan")
    expect(lines).toContain("Penjelasan:\nBaris pertama.")
    expect(lines).toContain("2. Jumlahkan hasil 3/4 sekarang.")
    expect(lines).toContain("• A: terlalu kecil")
    expect(lines).toContain("Paragraf kedua dengan penekanan dan &lt;script&gt;alert(1)&lt;/script&gt;.")
    expect(lines).toContain("x² + 1")
    expect(lines.join("\n")).not.toMatch(/##|\*\*|---/)
    expect(xml).toMatch(/<w:pStyle w:val="Heading2"\/>[\s\S]*?Menjumlahkan pecahan/)
    expect(xml).toMatch(/<w:b\/>(?:(?!<\/w:r>).)*Jawaban Benar: B/)
  })

  it("adds points per question and the total to the answer key", async () => {
    const lines = paragraphs(await docxXml(makeExam({ questions: [mcq, trueFalse, mcq] }), "kunci"))
    expect(lines).toContain("Setiap jawaban benar bernilai 100/3 poin.")
    expect(lines).toContain("Total: 100 poin")
  })

  it("embeds PNG and JPEG images at their aspect ratio without a browser", async () => {
    let launches = 0
    const layer = makeExportServiceLive({
      launchBrowser: async () => {
        launches += 1
        throw new Error("unused")
      }
    })
    const bytes = await serviceDocx(
      layer,
      makeExam({
        questions: [
          { ...mcq, image: { source: "upload", mediaType: "image/png", dataBase64: PNG } },
          { ...trueFalse, image: { source: "upload", mediaType: "image/jpeg", dataBase64: JPEG } }
        ]
      })
    )
    expect(media(bytes).sort().map((name) => name.split(".").pop())).toEqual(["jpg", "png"])
    const sizes = [...documentXml(bytes).matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)]
    expect(sizes).toHaveLength(2)
    for (const size of sizes) expect(Number(size[1]) / Number(size[2])).toBeCloseTo(2)
    expect(launches).toBe(0)
  })

  it("rasterizes figures, SVG images and WebP in one Browser Run call", async () => {
    const calls: Array<{ action: string; html: string }> = []
    setWorkerBrowserRun({
      quickAction: async (action, input) => {
        calls.push({ action, html: input.html })
        return Response.json({ success: true, result: rasterOutput(3) })
      }
    })
    const exam = makeExam({
      questions: [
        { ...mcq, figure: { type: "circle", radius: 7 }, image: { source: "svg", svg: SVG } },
        { ...trueFalse, image: { source: "upload", mediaType: "image/webp", dataBase64: WEBP } as never }
      ]
    })
    const bytes = await serviceDocx(ExportServiceLive, exam)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.action).toBe("content")
    expect(calls[0]?.html).toContain("<circle")
    expect(calls[0]?.html).toContain("data:image/webp;base64,")
    expect(drawings(bytes)).toBe(3)

    await serviceDocx(ExportServiceLive, exam, "kunci")
    expect(calls).toHaveLength(1)
  })

  it("rasterizes through the local browser page", async () => {
    let closed = false
    const handle: BrowserHandle = {
      close: async () => {},
      newPage: async () => ({
        setContent: async () => {},
        pdf: async () => new Uint8Array(),
        runScript: async () => rasterOutput(1),
        close: async () => {
          closed = true
        }
      })
    }
    const bytes = await serviceDocx(
      makeExportServiceLive({ launchBrowser: async () => handle }),
      makeExam({ questions: [{ ...mcq, figure: { type: "circle", radius: 7 } }] })
    )
    expect(drawings(bytes)).toBe(1)
    expect(closed).toBe(true)
  })

  it("still exports when rasterizing fails or returns garbage", async () => {
    const exam = makeExam({ questions: [{ ...mcq, figure: { type: "circle", radius: 7 } }] })
    const responses = [
      () => new Response("busy", { status: 429 }),
      () => Response.json({ success: true, result: "<div id=\"raster-done\"><output>AAAA</output></div>" }),
      () => Response.json({ nope: true })
    ]
    for (const respond of responses) {
      setWorkerBrowserRun({ quickAction: async () => respond() })
      const bytes = await serviceDocx(ExportServiceLive, exam)
      expect(drawings(bytes)).toBe(0)
      expect(paragraphs(documentXml(bytes))).toContain("[Gambar tidak dapat dimuat]")
    }
    setWorkerBrowserRun(undefined)
    const failing = makeExportServiceLive({
      launchBrowser: async () => {
        throw new Error("no browser")
      }
    })
    expect(paragraphs(documentXml(await serviceDocx(failing, exam)))).toContain("a. apel")
  })

  it("skips unsafe SVG without opening a browser", async () => {
    let calls = 0
    setWorkerBrowserRun({
      quickAction: async () => {
        calls += 1
        return Response.json({ success: true, result: rasterOutput(1) })
      }
    })
    const image = { source: "svg" as const, svg: "<svg><script>alert(1)</script></svg>" }
    const bytes = await serviceDocx(ExportServiceLive, makeExam({ questions: [{ ...mcq, image }] }))
    expect(calls).toBe(0)
    expect(drawings(bytes)).toBe(0)
  })

  it("rasterizes real figures with Chromium", async (ctx) => {
    const available = await chromium.launch({ headless: true }).then((b) => b.close()).then(() => true, () => false)
    if (!available) {
      ctx.skip()
      return
    }
    const bytes = await serviceDocx(
      ExportServiceLive,
      makeExam({
        questions: [{ ...mcq, figure: { type: "circle", radius: 7 }, image: { source: "svg", svg: SVG } }]
      })
    )
    expect(drawings(bytes)).toBe(2)
  }, 30_000)
})

describe("student export variants", () => {
  const multi: Question = {
    ...base,
    id: "q-3" as never,
    number: 3,
    _tag: "mcq_multi",
    text: "Pilih dua jawaban.",
    options: { a: "satu", b: "dua", c: "tiga", d: "empat" },
    correct: ["a", "c"]
  }
  const exam = makeExam({ questions: [mcq, trueFalse, multi], discussionMd: "RAHASIA PEMBAHASAN" })
  const flipped = makeExam({
    questions: [
      { ...mcq, correct: "d" },
      { ...trueFalse, statements: trueFalse.statements.map((s) => ({ ...s, answer: !s.answer })) },
      { ...multi, correct: ["b", "d"] }
    ],
    discussionMd: null
  })

  it("renders a lembar jawaban with answer choices and signature lines", async () => {
    const html = body(renderExamHtml(exam, "lembar_jawaban"))
    expect(html).toContain("LEMBAR JAWABAN")
    expect(html).toContain("Nama :")
    expect(html.match(/<span class="bubble">[A-D]<\/span>/g)).toHaveLength(8)
    expect(html.match(/<td class="bs">/g)).toHaveLength(6)
    expect(html).toContain("Tanda Tangan Siswa")
    expect(html).not.toContain("Bacalah pantun")

    const text = paragraphs(await docxXml(exam, "lembar_jawaban")).join("\n")
    expect(text).toContain("LEMBAR JAWABAN")
    expect(text).toContain("No. Absen :")
    expect(text).toContain("1.   ( A )   ( B )   ( C )   ( D )")
    expect(text).toContain("2.3   ( B )   ( S )")
    expect(text).toContain("Tanda Tangan Guru")
    expect(text).toContain("Nilai: ________ / 100")
    expect(text).not.toContain("Bacalah pantun")
  })

  it("puts the questions before the lembar jawaban in the combined file", async () => {
    const html = body(renderExamHtml(exam, "soal_lembar_jawaban"))
    expect(html.indexOf("Bacalah pantun")).toBeGreaterThan(0)
    expect(html).toMatch(/Bacalah pantun[\s\S]*<section class="paper page-break">[\s\S]*LEMBAR JAWABAN/)

    const xml = await docxXml(exam, "soal_lembar_jawaban")
    expect(xml).toMatch(/Bacalah pantun[\s\S]*<w:pageBreakBefore\/>[\s\S]*LEMBAR JAWABAN/)
  })

  it.each(["soal", "lembar_jawaban", "soal_lembar_jawaban"] as const)(
    "%s never depends on or contains the answer key",
    async (variant) => {
      const html = renderExamHtml(exam, variant)
      const xml = await docxXml(exam, variant)
      expect(html).toBe(renderExamHtml(flipped, variant))
      const stable = (value: string) => value.replaceAll(/r:id="[^"]+"/g, "")
      expect(stable(xml)).toBe(stable(await docxXml(flipped, variant)))
      for (const output of [body(html), xml]) {
        expect(output).not.toMatch(/kunci|RAHASIA|bernilai/i)
      }
    }
  )

  it("keeps figures in the combined DOCX", async () => {
    setWorkerBrowserRun({ quickAction: async () => Response.json({ success: true, result: rasterOutput(1) }) })
    const withFigure = makeExam({ questions: [{ ...mcq, figure: { type: "circle", radius: 7 } }] })
    expect(drawings(await serviceDocx(ExportServiceLive, withFigure, "soal_lembar_jawaban"))).toBe(1)
  })
})
