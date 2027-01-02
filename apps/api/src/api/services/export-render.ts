import {
  type ExportVariant,
  formatMcqOption,
  MCQ_OPTION_LETTERS,
  type Question,
  questionCorrectLabel,
  renderFigureSvg,
  SHEET_CREDIT,
  soalImageHtml
} from "@teacher-exam/shared"
import { Match } from "effect"
import { loadKatexCss } from "./export-katex-css.js"
import { type MarkdownSpan, parseMarkdown } from "./export-markdown.js"
import { escapeHtml, renderMathPart, renderMathText } from "./export-math.js"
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

const TRUE_FALSE_HEAD = `<thead><tr><th>Pernyataan</th><th>B</th><th>S</th></tr></thead>`
const BUBBLES = ANSWER_LETTERS.map((letter) => `<span class="bubble">${letter}</span>`).join("")

const trueFalseRow = (cell: string | number) => `<tr><td>${cell}</td><td class="bs">○</td><td class="bs">○</td></tr>`

function metaTableHtml(first: string, date: string, grade: string, duration: string, extra = ""): string {
  return `<table class="meta">` +
    `<tr><td>Nama : ............................................</td><td>${first}</td></tr>` +
    `<tr><td>No. Absen : ......................................</td><td>${escapeHtml(date)}</td></tr>` +
    `<tr><td>${escapeHtml(grade)}</td><td>${escapeHtml(duration)}</td></tr>${extra}</table>`
}

function paperHeaderHtml(exam: ExportExam): string {
  const { date, duration, grade, kop, subject, title, topics } = sheetHeader(exam)
  const logo = kop.logoDataUrl === null ? "" : `<img class="logo" alt="" src="${escapeHtml(kop.logoDataUrl)}">`
  const address = kop.address === "" ? "" : `<p class="address">${escapeHtml(kop.address)}</p>`
  return `<div class="kop">${logo}<p class="school">${escapeHtml(kop.name)}</p>${address}` +
    `<p class="title">${escapeHtml(title)}</p></div>` +
    metaTableHtml(
      `Mata Pelajaran : <strong>${escapeHtml(subject)}</strong>`,
      date,
      grade,
      duration,
      topics ? `<tr><td colspan="2">Materi : ${escapeHtml(topics)}</td></tr>` : ""
    )
}

function questionBodyHtml(q: Question): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", "mcq_multi", ({ options }) => {
      const lines = MCQ_OPTION_LETTERS.map((letter) => {
        const option = formatMcqOption(letter, options[letter])
        return `<p><span class="opt-letter">${option.label}</span> <span>${renderMathText(option.text)}</span></p>`
      })
      return `<div class="options">${lines.join("")}</div>`
    }),
    Match.tag("true_false", ({ statements }) => {
      const rows = statements.map((s) => trueFalseRow(renderMathText(s.text))).join("")
      return `<table class="tf">${TRUE_FALSE_HEAD}<tbody>${rows}</tbody></table>`
    }),
    Match.exhaustive
  )
}

function soalSectionHtml(exam: ExportExam): string {
  const instructions = exam.instructions
    ? `<div class="petunjuk"><p><strong>PETUNJUK PENGERJAAN:</strong></p><ol>${
      instructionLines(exam).map((l) => `<li>${escapeHtml(l)}</li>`).join("")
    }</ol></div>`
    : ""
  const items = exam.questions
    .map(
      (q) =>
        `<div class="soal">` +
        `<p><span class="num">${q.number}.</span> <span class="stem">${renderMathText(q.text)}</span></p>` +
        (q.figure ? `<div class="figure">${renderFigureSvg(q.figure)}</div>` : "") +
        (q.image ? soalImageHtml(q.image) : "") +
        questionBodyHtml(q) +
        `</div>`
    )
    .join("")
  return `<section class="paper">${paperHeaderHtml(exam)}${instructions}<div class="soal-grid">${items}</div></section>`
}

function answerRowHtml(q: Question): string {
  const choices = Match.value(q).pipe(
    Match.tag("mcq_single", "mcq_multi", () => BUBBLES),
    Match.tag("true_false", ({ statements }) => {
      const rows = statements.map((_, i) => trueFalseRow(i + 1)).join("")
      return `<table class="tf lj-tf">${TRUE_FALSE_HEAD}<tbody>${rows}</tbody></table>`
    }),
    Match.exhaustive
  )
  return `<div class="lj-row"><span class="num">${q.number}.</span>${choices}</div>`
}

function lembarJawabanSectionHtml(exam: ExportExam): string {
  const header = sheetHeader(exam)
  const columns = answerColumns(exam.questions)
    .map((column) => `<div>${column.map((q) => answerRowHtml(q)).join("")}</div>`)
    .join("")
  return [
    `<section class="paper page-break">`,
    `<div class="kop"><p class="school">${escapeHtml(header.kop.name)}</p><p class="title">LEMBAR JAWABAN</p>`,
    `<p class="sub">${escapeHtml(header.answerSheetSubtitle)}</p>`,
    header.topics ? `<p class="sub">${escapeHtml(header.topics)}</p>` : "",
    `</div>`,
    metaTableHtml(escapeHtml(header.answerSheetYear), header.date, header.grade, header.answerSheetDuration),
    `<div class="lj-grid">${columns}</div>`,
    `<div class="lj-grid lj-sign"><p>Tanda Tangan Siswa</p><p>Tanda Tangan Guru</p></div>`,
    `<p class="lj-score">${SCORE_LINE}</p>`,
    `</section>`
  ].join("")
}

function kunciSectionHtml(exam: ExportExam): string {
  const { subjectLine, type } = sheetHeader(exam)
  const score = scoringLines(exam)
  const cells = exam.questions
    .map((q) =>
      `<div class="kunci-cell"><span class="num">${q.number}.</span><span class="ans">${
        escapeHtml(questionCorrectLabel(q))
      }</span></div>`
    )
    .join("")
  return `<section class="paper page-break"><div class="center"><p class="title">KUNCI JAWABAN</p>` +
    `<p class="sub">${escapeHtml(`${type} ${subjectLine}`)}</p></div><div class="kunci-grid">${cells}</div>` +
    `<div class="skor"><p>${score.lead}<strong>${score.each}</strong>.</p><p><strong>${score.total}</strong></p></div></section>`
}

function spansHtml(spans: ReadonlyArray<MarkdownSpan>): string {
  return spans.map(({ bold, italic, part }) => {
    const html = part._tag === "text" ? renderMathPart(part).replaceAll("\n", "<br>") : renderMathPart(part)
    const emphasized = italic ? `<em>${html}</em>` : html
    return bold ? `<strong>${emphasized}</strong>` : emphasized
  }).join("").replaceAll("</strong><strong>", "").replaceAll("</em><em>", "")
}

function markdownHtml(markdown: string): string {
  return parseMarkdown(markdown).map((block) =>
    Match.value(block).pipe(
      Match.tag("heading", (h) => `<h${h.level}>${spansHtml(h.spans)}</h${h.level}>`),
      Match.tag("paragraph", (p) => `<p>${spansHtml(p.spans)}</p>`),
      Match.tag("list", (l) => {
        const tag = l.ordered ? "ol" : "ul"
        const start = l.ordered && l.start !== 1 ? ` start="${l.start}"` : ""
        return `<${tag}${start}>${l.items.map((item) => `<li>${spansHtml(item)}</li>`).join("")}</${tag}>`
      }),
      Match.tag("rule", () => "<hr>"),
      Match.exhaustive
    )
  ).join("")
}

function pembahasanSectionHtml(exam: ExportExam): string {
  const body = exam.discussionMd
    ? `<div class="prose">${markdownHtml(exam.discussionMd)}</div>`
    : `<p class="muted">${NO_DISCUSSION}</p>`
  return `<section class="paper page-break"><div class="center"><p class="title">PEMBAHASAN</p></div>${body}</section>`
}

function sheetTableHtml(exam: ExportExam, { headers, rows, title }: SheetTable): string {
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")
  const body = rows.map((row) =>
    `<tr>${
      row.map((cell, i) => i === 1 ? `<td class="stem">${renderMathText(cell)}</td>` : `<td>${escapeHtml(cell)}</td>`)
        .join("")
    }</tr>`
  ).join("")
  return `<section class="paper page-break"><div class="center"><p class="title">${escapeHtml(title)}</p><p>${
    escapeHtml(sheetHeader(exam).subjectLine)
  }</p></div><table class="sheet"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`
}

const SECTIONS: Record<ExportVariant, (exam: ExportExam) => string> = {
  soal: (exam) => soalSectionHtml(exam),
  lembar_jawaban: (exam) => lembarJawabanSectionHtml(exam),
  soal_lembar_jawaban: (exam) => soalSectionHtml(exam) + lembarJawabanSectionHtml(exam),
  kunci: (exam) => kunciSectionHtml(exam),
  pembahasan: (exam) => pembahasanSectionHtml(exam),
  kisi_kisi: (exam) => sheetTableHtml(exam, kisiKisiTable(exam)),
  kartu_soal: (exam) => sheetTableHtml(exam, kartuSoalTable(exam))
}

/**
 * Renders a self-contained HTML document for headless Chromium PDF export.
 * Pure (string in → string out) so the renderer is swappable and unit-testable.
 */
export function renderExamHtml(exam: ExportExam, variant: ExportVariant): string {
  const section = SECTIONS[variant](exam)
  const css = loadKatexCss()
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(exam.title)} — ${escapeHtml(variant)}</title>
<style>
${css}
* { box-sizing: border-box; }
body { margin: 0; font-family: "Lora", Georgia, "Times New Roman", serif; color: #000; background: #fff; }
.paper { width: 100%; max-width: 794px; margin: 0 auto; padding: 40px 48px; }
.page-break { page-break-before: always; }
.kop { text-align: center; border-bottom: 2px solid #000; padding-bottom: 12px; margin-bottom: 16px; }
.kop .school { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; margin: 0; }
.kop .address { font-size: 12px; margin: 2px 0 0; }
.kop .logo { display: block; width: 64px; height: 64px; object-fit: contain; margin: 0 auto 6px; }
.kop .title { font-size: 15px; font-weight: 700; text-transform: uppercase; margin: 4px 0 0; text-decoration: underline; }
.meta { width: 100%; font-size: 13px; margin: 0 0 16px; border-collapse: collapse; }
.meta td { padding: 2px 0; }
.petunjuk { border: 1px solid #000; padding: 10px 12px; margin: 0 0 20px; font-size: 13px; }
.petunjuk ol { margin: 4px 0 0; padding-left: 18px; }
.soal-grid { column-count: 2; column-gap: 32px; font-size: 13px; line-height: 1.5; }
.soal { break-inside: avoid; margin-bottom: 16px; }
.soal .num { font-weight: 700; margin-right: 4px; }
.stem { white-space: pre-line; }
.options { margin: 4px 0 0; }
.options p { margin: 1px 0; }
.opt-letter { font-weight: 600; margin-right: 4px; }
.figure { text-align: center; margin: 8px 0; }
.figure svg { max-width: 240px; height: auto; }
.soal-stimulus { text-align: center; margin: 8px 0; }
.soal-stimulus svg, .soal-stimulus img { max-width: 220px; max-height: 180px; height: auto; }
.tf { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
.tf th, .tf td { border: 1px solid rgba(0,0,0,.4); padding: 3px 6px; text-align: center; }
.tf td:first-child { text-align: left; }
.tf .bs { width: 28px; }
.center { text-align: center; }
.center .title { font-size: 15px; font-weight: 700; text-transform: uppercase; margin: 0 0 4px; }
.center .sub { font-size: 13px; margin: 0; }
.kunci-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-top: 16px; }
.kunci-cell { display: flex; justify-content: space-between; border: 1px solid rgba(0,0,0,.4); padding: 6px 8px; font-family: monospace; }
.kunci-cell .num { font-weight: 600; }
.kunci-cell .ans { font-weight: 700; }
.kop .sub { font-size: 13px; margin: 4px 0 0; }
.lj-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; font-size: 13px; }
.lj-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; break-inside: avoid; }
.lj-row .num { width: 28px; text-align: right; font-family: monospace; font-weight: 600; }
.bubble { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 1px solid #000; border-radius: 50%; font: 11px monospace; }
.lj-tf { width: 180px; margin: 0; font-size: 11px; }
.lj-sign { margin-top: 64px; break-inside: avoid; }
.lj-sign p { border-top: 1px solid #000; padding-top: 4px; text-align: center; margin: 0; }
.lj-score { margin-top: 24px; text-align: right; font-size: 15px; font-weight: 700; }
.skor { margin-top: 24px; text-align: center; font-size: 13px; }
.skor p { margin: 0 0 4px; }
.sheet { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 12px; }
.sheet th, .sheet td { border: 1px solid rgba(0,0,0,.4); padding: 4px 6px; text-align: left; vertical-align: top; }
.prose { font-size: 13px; line-height: 1.6; }
.prose p { margin: 0 0 8px; }
.prose h1, .prose h2, .prose h3, .prose h4, .prose h5, .prose h6 { font-size: 14px; margin: 16px 0 6px; break-after: avoid; }
.prose h1 { font-size: 16px; }
.prose ol, .prose ul { margin: 0 0 8px; padding-left: 22px; }
.prose hr { border: 0; border-top: 1px solid rgba(0,0,0,.3); margin: 14px 0; }
.muted { color: #555; font-size: 13px; }
.sheet-credit { margin-top: 28px; font-size: 11px; text-align: center; }
@media print { body { background: #fff; } }
</style>
</head>
<body>
${section}
<p class="sheet-credit"><a href="${SHEET_CREDIT.url}">${escapeHtml(SHEET_CREDIT.sentence)}</a></p>
</body>
</html>`
}
