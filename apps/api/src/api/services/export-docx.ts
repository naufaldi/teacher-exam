import {
  type ExportVariant,
  formatMcqOption,
  MCQ_OPTION_LETTERS,
  type Question,
  questionCorrectLabel,
  SHEET_CREDIT
} from "@teacher-exam/shared"
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  type IParagraphOptions,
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
  ANSWER_LETTERS,
  answerColumns,
  type ExportExam,
  instructionLines,
  kartuSoalTable,
  kisiKisiTable,
  NO_DISCUSSION,
  SCORE_LINE,
  scoringLines,
  sheetHeader,
  type SheetTable
} from "./export-sheet.js"

type Blocks = Array<Paragraph | Table>
type DocxImages = ReadonlyArray<ReadonlyArray<DocxImage | null>>

const CONTENT_WIDTH = 9000
const HALF = CONTENT_WIDTH / 2
const NAME_LINE = "Nama : ........................................"
const ABSEN_LINE = "No. Absen : .................................."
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
const KOP_RULE = { style: BorderStyle.SINGLE, size: 12, color: "000000", space: 6 }

const boldRun = (text: string) => new TextRun({ text, bold: true })
const spacer = () => new Paragraph({ text: "" })
const centered = (children: NonNullable<IParagraphOptions["children"]>, options: IParagraphOptions = {}) =>
  new Paragraph({ alignment: AlignmentType.CENTER, ...options, children })
const centeredText = (text: string, bold = false) => centered([new TextRun({ text, bold })])
const heading = (title: string) => centered([boldRun(title)], { heading: HeadingLevel.HEADING_1 })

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

function sizedCell(width: number, children: Blocks, columnSpan = 1): TableCell {
  return new TableCell({ width: { size: width, type: WidthType.DXA }, columnSpan, children })
}

const pairRow = (left: Paragraph, right: Paragraph) =>
  new TableRow({ children: [sizedCell(HALF, [left]), sizedCell(HALF, [right])] })

function metaTable(first: Paragraph, date: string, grade: string, duration: string, full?: string): Table {
  return sizedTable([HALF, HALF], [
    pairRow(new Paragraph(NAME_LINE), first),
    pairRow(new Paragraph(ABSEN_LINE), new Paragraph(date)),
    pairRow(new Paragraph(grade), new Paragraph(duration)),
    ...(full === undefined ? [] : [new TableRow({ children: [sizedCell(CONTENT_WIDTH, [new Paragraph(full)], 2)] })])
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

function headerParagraphs(exam: ExportExam): Blocks {
  const { date, duration, grade, kop, subject, title, topics } = sheetHeader(exam)
  const image = logoRun(kop.logoDataUrl)
  return [
    ...(image === null ? [] : [centered([image])]),
    centered([boldRun(kop.name)]),
    ...(kop.address === "" ? [] : [centered([new TextRun({ text: kop.address })])]),
    centered([boldRun(title)], { border: { bottom: KOP_RULE }, spacing: { after: 200 } }),
    metaTable(
      new Paragraph({ children: [new TextRun("Mata Pelajaran : "), boldRun(subject)] }),
      date,
      grade,
      duration,
      topics ? `Materi : ${topics}` : undefined
    ),
    spacer()
  ]
}

function instructionsBox(exam: ExportExam): Blocks {
  const lines = instructionLines(exam)
  if (lines.length === 0) return []
  const border = { top: BOX_BORDER, bottom: BOX_BORDER, left: BOX_BORDER, right: BOX_BORDER }
  return [
    new Paragraph({ border, children: [boldRun("PETUNJUK PENGERJAAN:")] }),
    ...lines.map((line, i) => new Paragraph({ border, text: `${i + 1}. ${line}` })),
    spacer()
  ]
}

function imageParagraph(image: DocxImage | null): Paragraph {
  if (image === null) return centered([new TextRun({ text: "[Gambar tidak dapat dimuat]", italics: true })])
  const { data, height, type, width } = image
  return centered([new ImageRun({ type, data, transformation: { width, height } })], {
    spacing: { before: 80, after: 80 }
  })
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

function questionBody(q: Question): Blocks {
  return Match.value(q).pipe(
    Match.tag("mcq_single", "mcq_multi", ({ options }): Blocks =>
      MCQ_OPTION_LETTERS.map((letter) =>
        new Paragraph({
          indent: { left: 360 },
          children: textRuns(renderMathPlain(formatMcqOption(letter, options[letter]).line))
        })
      )),
    Match.tag("true_false", (tf): Blocks => [trueFalseTable(tf.statements)]),
    Match.exhaustive
  )
}

function soalChildren(exam: ExportExam, images: DocxImages): Blocks {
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
      ...questionBody(q)
    ])
  ]
}

function choiceLine(label: string, choices: ReadonlyArray<string>): Paragraph {
  return new Paragraph({
    spacing: { after: 120 },
    children: [boldRun(`${label} `), new TextRun(choices.map((choice) => `  ( ${choice} ) `).join("").trimEnd())]
  })
}

function answerLines(questions: ReadonlyArray<Question>): Array<Paragraph> {
  const lines = questions.flatMap((q) =>
    Match.value(q).pipe(
      Match.tag("mcq_single", "mcq_multi", (mcq) => [choiceLine(`${mcq.number}.`, ANSWER_LETTERS)]),
      Match.tag("true_false", (tf) => tf.statements.map((_, i) => choiceLine(`${tf.number}.${i + 1}`, ["B", "S"]))),
      Match.exhaustive
    )
  )
  return lines.length > 0 ? lines : [new Paragraph("")]
}

function signature(label: string): Paragraph {
  return centered([new TextRun(label)], {
    spacing: { before: 900 },
    indent: { left: 400, right: 400 },
    border: { top: { style: BorderStyle.SINGLE, size: 6, color: "000000", space: 4 } }
  })
}

function lembarJawabanChildren(exam: ExportExam, pageBreakBefore: boolean): Blocks {
  const header = sheetHeader(exam)
  return [
    centered([boldRun(header.kop.name)], { pageBreakBefore }),
    centeredText("LEMBAR JAWABAN", true),
    centeredText(header.answerSheetSubtitle),
    ...(header.topics ? [centeredText(header.topics)] : []),
    new Paragraph({ border: { top: KOP_RULE }, spacing: { before: 120 } }),
    metaTable(new Paragraph(header.answerSheetYear), header.date, header.grade, header.answerSheetDuration),
    new Paragraph(""),
    sizedTable([HALF, HALF], [
      new TableRow({ children: answerColumns(exam.questions).map((column) => sizedCell(HALF, answerLines(column))) }),
      new TableRow({
        cantSplit: true,
        children: ["Tanda Tangan Siswa", "Tanda Tangan Guru"].map((label) => sizedCell(HALF, [signature(label)]))
      })
    ], false),
    new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 360 }, children: [boldRun(SCORE_LINE)] })
  ]
}

function titledTable(title: string, exam: ExportExam, size: number, rows: Array<TableRow>): Blocks {
  return [
    heading(title),
    centered([new TextRun(sheetHeader(exam).subjectLine)]),
    spacer(),
    new Table({ width: { size, type: "pct" }, rows })
  ]
}

function kunciChildren(exam: ExportExam): Blocks {
  const score = scoringLines(exam)
  const cell = (text: string) => new TableCell({ children: [new Paragraph({ children: [boldRun(text)] })] })
  const rows = exam.questions.map((q) =>
    new TableRow({ children: [cell(`${q.number}.`), cell(questionCorrectLabel(q))] })
  )
  return [
    ...titledTable("KUNCI JAWABAN", exam, 60, rows),
    centered([new TextRun(score.lead), boldRun(score.each), new TextRun(".")], { spacing: { before: 300 } }),
    centered([boldRun(score.total)])
  ]
}

function textCell(text: string, bold = false): TableCell {
  return new TableCell({ children: [new Paragraph({ children: textRuns(text, { bold }) })] })
}

function sheetTable(exam: ExportExam, { headers, rows, title }: SheetTable, boldColumn = -1): Blocks {
  return titledTable(title, exam, 100, [
    new TableRow({ tableHeader: true, children: headers.map((label) => textCell(label, true)) }),
    ...rows.map((row) =>
      new TableRow({
        children: row.map((cell, i) => textCell(i === 1 ? renderMathPlain(cell) : cell, i === boldColumn))
      })
    )
  ])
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

function kisiKisiChildren(exam: ExportExam): Blocks {
  const extra = optionalCodeColumns(exam)
  const { headers, rows, title } = kisiKisiTable(exam)
  return sheetTable(exam, {
    title,
    headers: [...headers, ...extra.map((column) => column.label)],
    rows: rows.map((row, i) => [
      ...row,
      ...extra.map((column) => readOptionalText(exam.questions[i] ?? {}, column.key) ?? "")
    ])
  })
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

const SECTIONS: Record<ExportVariant, (exam: ExportExam, images: DocxImages) => Blocks> = {
  soal: (exam, images) => soalChildren(exam, images),
  lembar_jawaban: (exam) => lembarJawabanChildren(exam, false),
  soal_lembar_jawaban: (exam, images) => [...soalChildren(exam, images), ...lembarJawabanChildren(exam, true)],
  kunci: (exam) => kunciChildren(exam),
  pembahasan: (exam) => [
    heading("PEMBAHASAN"),
    ...(exam.discussionMd ? markdownParagraphs(exam.discussionMd) : [new Paragraph({ text: NO_DISCUSSION })])
  ],
  kisi_kisi: (exam) => kisiKisiChildren(exam),
  kartu_soal: (exam) => sheetTable(exam, kartuSoalTable(exam), 2)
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
  const credit = centered([
    new ExternalHyperlink({
      link: SHEET_CREDIT.url,
      children: [new TextRun({ text: SHEET_CREDIT.sentence, style: "Hyperlink" })]
    })
  ], { spacing: { before: 360 } })
  const doc = new Document({ sections: [{ children: [...SECTIONS[variant](exam, images), credit] }] })
  return new Uint8Array(await Packer.toBuffer(doc))
}
