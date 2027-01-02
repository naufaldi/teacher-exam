import {
  type ExportVariant,
  formatMcqOption,
  MCQ_OPTION_LETTERS,
  resolveExamSubjectLabel,
  SHEET_CREDIT
} from "@teacher-exam/shared"
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType
} from "docx"
import { Match } from "effect"
import { type DocxImage, loadDocxImages, type Rasterize } from "./export-docx-images.js"
import { type MarkdownSpan, parseMarkdown } from "./export-markdown.js"
import { renderMathPartPlain, renderMathPlain } from "./export-math.js"
import {
  answerColumns,
  examDateLabel,
  examKop,
  type ExportExam,
  instructionLines,
  pointsPerQuestion,
  TOTAL_POINTS,
  totalPoints
} from "./export-sheet.js"

type DocxImages = ReadonlyArray<ReadonlyArray<DocxImage | null>>

const CONTENT_WIDTH = 9000
const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }
const NO_BORDERS = {
  top: NO_BORDER,
  bottom: NO_BORDER,
  left: NO_BORDER,
  right: NO_BORDER,
  insideHorizontal: NO_BORDER,
  insideVertical: NO_BORDER
}
const BOX_BORDER = { style: BorderStyle.SINGLE, size: 6, color: "000000", space: 6 }

const EXAM_TYPE_KOP_LABELS: Record<string, string> = {
  latihan: "LATIHAN SOAL",
  formatif: "ULANGAN HARIAN",
  sts: "PENILAIAN TENGAH SEMESTER",
  sas: "PENILAIAN AKHIR SEMESTER",
  tka: "TKA"
}

function kopLabelFor(examType: string): string {
  return EXAM_TYPE_KOP_LABELS[examType] ?? examType.toUpperCase()
}

function subjectLabel(exam: ExportExam): string {
  return resolveExamSubjectLabel(exam)
}

function textRuns(text: string, style: { bold?: boolean; italics?: boolean } = {}): Array<TextRun> {
  return text.split(/\r?\n/).map((line, i) => new TextRun({ text: line, ...style, ...(i > 0 ? { break: 1 } : {}) }))
}

function sizedTable(widths: ReadonlyArray<number>, rows: Array<TableRow>, bordered = true): Table {
  return new Table({
    width: { size: widths.reduce((sum, w) => sum + w, 0), type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    ...(bordered ? {} : { borders: NO_BORDERS }),
    rows
  })
}

function sizedCell(width: number, children: Array<Paragraph | Table>, columnSpan = 1): TableCell {
  return new TableCell({ width: { size: width, type: WidthType.DXA }, columnSpan, children })
}

function twoColumnTable(rows: ReadonlyArray<readonly [Paragraph, Paragraph]>, full?: Paragraph): Table {
  const half = CONTENT_WIDTH / 2
  return sizedTable([half, half], [
    ...rows.map(([left, right]) => new TableRow({ children: [sizedCell(half, [left]), sizedCell(half, [right])] })),
    ...(full === undefined ? [] : [new TableRow({ children: [sizedCell(CONTENT_WIDTH, [full], 2)] })])
  ], false)
}

const LOGO_DATA_URL = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/

function logoRun(dataUrl: string | null): ImageRun | null {
  if (dataUrl === null) return null
  const match = LOGO_DATA_URL.exec(dataUrl)
  const kind = match?.[1]
  const bytes = match?.[2]
  if (kind === undefined || bytes === undefined) return null
  return new ImageRun({
    type: kind === "png" ? "png" : "jpg",
    data: Buffer.from(bytes, "base64"),
    transformation: { width: 64, height: 64 }
  })
}

function headerParagraphs(exam: ExportExam): Array<Paragraph | Table> {
  const kop = examKop(exam)
  const image = logoRun(kop.logoDataUrl)
  const topics = exam.topics.join(" · ")
  return [
    ...(image === null
      ? []
      : [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [image]
        })
      ]),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: kop.name, bold: true })]
    }),
    ...(kop.address === ""
      ? []
      : [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: kop.address })]
        })
      ]),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: "000000", space: 6 } },
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `${kopLabelFor(exam.examType)} Tahun Pelajaran ${exam.academicYear ?? "____/____"}`,
          bold: true
        })
      ]
    }),
    twoColumnTable([
      [
        new Paragraph("Nama : ........................................"),
        new Paragraph({
          children: [new TextRun("Mata Pelajaran : "), new TextRun({ text: subjectLabel(exam), bold: true })]
        })
      ],
      [
        new Paragraph("No. Absen : .................................."),
        new Paragraph(`Hari/Tanggal : ${examDateLabel(exam)}`)
      ],
      [new Paragraph(`Kelas : ${exam.grade} SD`), new Paragraph(`Waktu : ${exam.durationMinutes ?? 60} menit`)]
    ], topics ? new Paragraph(`Materi : ${topics}`) : undefined),
    new Paragraph({ text: "" })
  ]
}

function instructionsBox(exam: ExportExam): Array<Paragraph | Table> {
  const lines = instructionLines(exam)
  if (lines.length === 0) return []
  const border = { top: BOX_BORDER, bottom: BOX_BORDER, left: BOX_BORDER, right: BOX_BORDER }
  return [
    new Paragraph({ border, children: [new TextRun({ text: "PETUNJUK PENGERJAAN:", bold: true })] }),
    ...lines.map((line, i) => new Paragraph({ border, text: `${i + 1}. ${line}` })),
    new Paragraph({ text: "" })
  ]
}

function imageParagraph(image: DocxImage | null): Paragraph {
  if (image === null) {
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: "[Gambar tidak dapat dimuat]", italics: true })]
    })
  }
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 80, after: 80 },
    children: [
      new ImageRun({ type: image.type, data: image.data, transformation: { width: image.width, height: image.height } })
    ]
  })
}

function mcqOptionLines(options: { a: string; b: string; c: string; d: string }): Array<Paragraph> {
  return MCQ_OPTION_LETTERS.map((letter) =>
    new Paragraph({
      indent: { left: 360 },
      children: textRuns(renderMathPlain(formatMcqOption(letter, options[letter]).line))
    })
  )
}

function trueFalseTable(statements: ReadonlyArray<{ text: string }>): Table {
  const widths = [7400, 800, 800]
  const row = (cells: ReadonlyArray<string>, header = false) =>
    new TableRow({
      tableHeader: header,
      cantSplit: true,
      children: cells.map((cell, i) =>
        sizedCell(widths[i] ?? 800, [
          new Paragraph({
            alignment: i === 0 ? AlignmentType.LEFT : AlignmentType.CENTER,
            children: textRuns(cell, { bold: header })
          })
        ])
      )
    })
  return sizedTable(widths, [
    row(["Pernyataan", "B", "S"], true),
    ...statements.map((s) => row([renderMathPlain(s.text), "○", "○"]))
  ])
}

function soalChildren(exam: ExportExam, images: DocxImages): Array<Paragraph | Table> {
  return [
    ...headerParagraphs(exam),
    ...instructionsBox(exam),
    ...exam.questions.flatMap((q, index) => [
      new Paragraph({
        children: textRuns(`${q.number}. ${renderMathPlain(q.text)}`),
        spacing: { before: 200, after: 60 },
        keepNext: true
      }),
      ...(images[index] ?? []).map((image) => imageParagraph(image)),
      ...Match.value(q).pipe(
        Match.tag("mcq_single", (mcq): Array<Paragraph | Table> => mcqOptionLines(mcq.options)),
        Match.tag("mcq_multi", (mcq): Array<Paragraph | Table> => mcqOptionLines(mcq.options)),
        Match.tag("true_false", (tf): Array<Paragraph | Table> => [trueFalseTable(tf.statements)]),
        Match.exhaustive
      )
    ])
  ]
}

function choiceLine(label: string, choices: ReadonlyArray<string>): Paragraph {
  return new Paragraph({
    spacing: { after: 120 },
    children: [
      new TextRun({ text: `${label} `, bold: true }),
      new TextRun(choices.map((choice) => `  ( ${choice} ) `).join("").trimEnd())
    ]
  })
}

function answerLines(questions: ReadonlyArray<ExportExam["questions"][number]>): Array<Paragraph> {
  const letters = MCQ_OPTION_LETTERS.map((letter) => letter.toUpperCase())
  const lines = questions.flatMap((q) =>
    Match.value(q).pipe(
      Match.tag("mcq_single", (mcq) => [choiceLine(`${mcq.number}.`, letters)]),
      Match.tag("mcq_multi", (mcq) => [choiceLine(`${mcq.number}.`, letters)]),
      Match.tag(
        "true_false",
        (tf) => tf.statements.map((_, i) => choiceLine(`${tf.number}.${i + 1}`, ["B", "S"]))
      ),
      Match.exhaustive
    )
  )
  return lines.length > 0 ? lines : [new Paragraph("")]
}

function lembarJawabanChildren(exam: ExportExam, pageBreakBefore: boolean): Array<Paragraph | Table> {
  const centered = (text: string, bold = false) =>
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text, bold })] })
  const topics = exam.topics.join(" · ")
  const half = CONTENT_WIDTH / 2
  const signature = (label: string) =>
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 900 },
      indent: { left: 400, right: 400 },
      border: { top: { style: BorderStyle.SINGLE, size: 6, color: "000000", space: 4 } },
      children: [new TextRun(label)]
    })
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      pageBreakBefore,
      children: [new TextRun({ text: examKop(exam).name, bold: true })]
    }),
    centered("LEMBAR JAWABAN", true),
    centered(`${kopLabelFor(exam.examType)} · ${subjectLabel(exam)} — Kelas ${exam.grade} SD`),
    ...(topics ? [centered(topics)] : []),
    new Paragraph({
      border: { top: { style: BorderStyle.SINGLE, size: 12, color: "000000", space: 6 } },
      spacing: { before: 120 }
    }),
    twoColumnTable([
      [
        new Paragraph("Nama : ........................................"),
        new Paragraph(`Tahun Pelajaran : ${exam.academicYear || "____/____"}`)
      ],
      [
        new Paragraph("No. Absen : .................................."),
        new Paragraph(`Hari/Tanggal : ${examDateLabel(exam)}`)
      ],
      [new Paragraph(`Kelas : ${exam.grade} SD`), new Paragraph(`Waktu : ${exam.durationMinutes || 60} menit`)]
    ]),
    new Paragraph(""),
    sizedTable([half, half], [
      new TableRow({ children: answerColumns(exam.questions).map((column) => sizedCell(half, answerLines(column))) }),
      new TableRow({
        cantSplit: true,
        children: ["Tanda Tangan Siswa", "Tanda Tangan Guru"].map((label) => sizedCell(half, [signature(label)]))
      })
    ], false),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 360 },
      children: [new TextRun({ text: `Nilai: ________ / ${TOTAL_POINTS}`, bold: true })]
    })
  ]
}

function correctLabel(q: ExportExam["questions"][number]): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (mcq) => mcq.correct.toUpperCase()),
    Match.tag("mcq_multi", (mcq) => mcq.correct.map((l) => l.toUpperCase()).join(", ")),
    Match.tag("true_false", (tf) => tf.statements.map((s) => (s.answer ? "B" : "S")).join(", ")),
    Match.exhaustive
  )
}

function kunciChildren(exam: ExportExam): Array<Paragraph | Table> {
  const cells = exam.questions.map(
    (q) =>
      new TableRow({
        children: [
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: `${q.number}.`, bold: true })] })]
          }),
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: correctLabel(q), bold: true })] })]
          })
        ]
      })
  )
  return [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: "KUNCI JAWABAN", bold: true })]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun(`${subjectLabel(exam)} — Kelas ${exam.grade} SD`)]
    }),
    new Paragraph({ text: "" }),
    new Table({ width: { size: 60, type: "pct" }, rows: cells }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 300 },
      children: [
        new TextRun("Setiap jawaban benar bernilai "),
        new TextRun({ text: `${pointsPerQuestion(exam.questions.length)} poin`, bold: true }),
        new TextRun(".")
      ]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: `Total: ${totalPoints(exam.questions.length)} poin`, bold: true })]
    })
  ]
}

function textCell(text: string, bold = false): TableCell {
  return new TableCell({
    children: [new Paragraph({ children: textRuns(text, { bold }) })]
  })
}

function headerRow(labels: ReadonlyArray<string>): TableRow {
  return new TableRow({
    tableHeader: true,
    children: labels.map((label) => textCell(label, true))
  })
}

function questionTypeLabel(q: ExportExam["questions"][number]): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", () => "Pilihan ganda"),
    Match.tag("mcq_multi", () => "Pilihan ganda kompleks"),
    Match.tag("true_false", () => "Benar/Salah"),
    Match.exhaustive
  )
}

function readOptionalText(q: object, key: string): string | undefined {
  if (!Object.hasOwn(q, key)) return undefined
  const value = (q as Record<string, unknown>)[key]
  return typeof value === "string" && value.trim() !== "" ? value : undefined
}

/** Columns that only appear when at least one stored question carries the code. */
function optionalCodeColumns(exam: ExportExam): Array<{ key: string; label: string }> {
  const candidates = [
    { key: "cp", label: "CP" },
    { key: "tp", label: "TP" },
    { key: "cognitive_level", label: "Level kognitif" }
  ]
  return candidates.filter((column) => exam.questions.some((q) => readOptionalText(q, column.key) !== undefined))
}

function titledRows(title: string, exam: ExportExam, rows: Array<TableRow>): Array<Paragraph | Table> {
  return [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: title, bold: true })]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun(`${subjectLabel(exam)} — Kelas ${exam.grade} SD`)]
    }),
    new Paragraph({ text: "" }),
    new Table({ width: { size: 100, type: "pct" }, rows })
  ]
}

function kisiKisiChildren(exam: ExportExam): Array<Paragraph | Table> {
  const extra = optionalCodeColumns(exam)
  const rows = [
    headerRow(["No", "Soal", "Tipe", "Level", "Topik", ...extra.map((column) => column.label)]),
    ...exam.questions.map(
      (q) =>
        new TableRow({
          children: [
            textCell(String(q.number)),
            textCell(renderMathPlain(q.text)),
            textCell(questionTypeLabel(q)),
            textCell(q.difficulty ?? ""),
            textCell(q.topic ?? ""),
            ...extra.map((column) => textCell(readOptionalText(q, column.key) ?? ""))
          ]
        })
    )
  ]
  return titledRows("KISI-KISI", exam, rows)
}

function kartuSoalChildren(exam: ExportExam): Array<Paragraph | Table> {
  const rows = [
    headerRow(["No", "Soal", "Kunci"]),
    ...exam.questions.map(
      (q) =>
        new TableRow({
          children: [
            textCell(String(q.number)),
            textCell(renderMathPlain(q.text)),
            textCell(correctLabel(q), true)
          ]
        })
    )
  ]
  return titledRows("KARTU SOAL", exam, rows)
}

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6
]

function spanRuns(spans: ReadonlyArray<MarkdownSpan>): Array<TextRun> {
  return spans.flatMap(({ bold, italic, part }) => textRuns(renderMathPartPlain(part), { bold, italics: italic }))
}

function markdownParagraphs(markdown: string): Array<Paragraph> {
  return parseMarkdown(markdown).flatMap((block) =>
    Match.value(block).pipe(
      Match.tag("heading", (h) => [
        new Paragraph({ heading: HEADINGS[h.level - 1] ?? HeadingLevel.HEADING_6, children: spanRuns(h.spans) })
      ]),
      Match.tag("paragraph", (p) => [new Paragraph({ spacing: { after: 120 }, children: spanRuns(p.spans) })]),
      Match.tag("list", (l) =>
        l.items.map((item, i) =>
          new Paragraph({
            indent: { left: 480, hanging: 300 },
            spacing: { after: i === l.items.length - 1 ? 120 : 40 },
            children: [new TextRun(l.ordered ? `${l.start + i}. ` : "• "), ...spanRuns(item)]
          })
        )),
      Match.tag("rule", () => [
        new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "999999", space: 1 } } })
      ]),
      Match.exhaustive
    )
  )
}

function pembahasanChildren(exam: ExportExam): Array<Paragraph | Table> {
  return [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: "PEMBAHASAN", bold: true })]
    }),
    ...(exam.discussionMd
      ? markdownParagraphs(exam.discussionMd)
      : [new Paragraph({ text: "Pembahasan belum dibuat untuk ujian ini." })])
  ]
}

function variantChildren(
  exam: ExportExam,
  variant: ExportVariant,
  images: DocxImages
): Array<Paragraph | Table> {
  return Match.value(variant).pipe(
    Match.when("soal", () => soalChildren(exam, images)),
    Match.when("lembar_jawaban", () => lembarJawabanChildren(exam, false)),
    Match.when(
      "soal_lembar_jawaban",
      () => [...soalChildren(exam, images), ...lembarJawabanChildren(exam, true)]
    ),
    Match.when("kunci", () => kunciChildren(exam)),
    Match.when("pembahasan", () => pembahasanChildren(exam)),
    Match.when("kisi_kisi", () => kisiKisiChildren(exam)),
    Match.when("kartu_soal", () => kartuSoalChildren(exam)),
    Match.exhaustive
  )
}

function sheetCreditParagraphs(): Array<Paragraph> {
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 360 },
      children: [
        new ExternalHyperlink({
          link: SHEET_CREDIT.url,
          children: [new TextRun({ text: SHEET_CREDIT.sentence, style: "Hyperlink" })]
        })
      ]
    })
  ]
}

/** Builds a DOCX file from an exam + variant and returns its bytes. `rasterize` converts SVG and WebP images. */
export async function renderExamDocx(
  exam: ExportExam,
  variant: ExportVariant,
  rasterize?: Rasterize
): Promise<Uint8Array> {
  const images = variant === "soal" || variant === "soal_lembar_jawaban"
    ? await loadDocxImages(exam.questions, rasterize)
    : []
  const doc = new Document({
    sections: [{ children: [...variantChildren(exam, variant, images), ...sheetCreditParagraphs()] }]
  })
  const buffer = await Packer.toBuffer(doc)
  return new Uint8Array(buffer)
}
