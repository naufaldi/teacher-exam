import {
  type ExportVariant,
  formatMcqOption,
  MCQ_OPTION_LETTERS,
  resolveExamSubjectLabel,
  SHEET_CREDIT,
  soalImageHtml
} from "@teacher-exam/shared"
import { renderFigureSvg } from "@teacher-exam/shared"
import { Match } from "effect"
import { loadKatexCss } from "./export-katex-css.js"
import { type MarkdownSpan, parseMarkdown } from "./export-markdown.js"
import { escapeHtml, renderMathPart, renderMathText } from "./export-math.js"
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

function examTypeOf(exam: ExportExam): string {
  return exam.examType
}

function paperHeaderHtml(exam: ExportExam): string {
  const kop = examKop(exam)
  const year = exam.academicYear ?? "____/____"
  const date = examDateLabel(exam)
  const duration = exam.durationMinutes ?? 60
  const topics = exam.topics.join(" · ")
  const logo = kop.logoDataUrl === null
    ? ""
    : `<img class="logo" alt="" src="${escapeHtml(kop.logoDataUrl)}">`
  const address = kop.address === "" ? "" : `<p class="address">${escapeHtml(kop.address)}</p>`
  return [
    `<div class="kop">`,
    logo,
    `<p class="school">${escapeHtml(kop.name)}</p>`,
    address,
    `<p class="title">${escapeHtml(kopLabelFor(examTypeOf(exam)))} Tahun Pelajaran ${escapeHtml(year)}</p>`,
    `</div>`,
    `<table class="meta">`,
    `<tr><td>Nama : ............................................</td><td>Mata Pelajaran : <strong>${
      escapeHtml(
        subjectLabel(exam)
      )
    }</strong></td></tr>`,
    `<tr><td>No. Absen : ......................................</td><td>Hari/Tanggal : ${escapeHtml(date)}</td></tr>`,
    `<tr><td>Kelas : ${escapeHtml(String(exam.grade))} SD</td><td>Waktu : ${
      escapeHtml(
        String(duration)
      )
    } menit</td></tr>`,
    topics ? `<tr><td colspan="2">Materi : ${escapeHtml(topics)}</td></tr>` : "",
    `</table>`
  ].join("")
}

function optionsHtml(options: { a: string; b: string; c: string; d: string }): string {
  return MCQ_OPTION_LETTERS.map((letter) => {
    const option = formatMcqOption(letter, options[letter])
    return `<p><span class="opt-letter">${option.label}</span> <span>${renderMathText(option.text)}</span></p>`
  }).join("")
}

function trueFalseTableHtml(statements: ReadonlyArray<{ text: string }>): string {
  const rows = statements
    .map(
      (s) => `<tr><td>${renderMathText(s.text)}</td><td class="bs">○</td><td class="bs">○</td></tr>`
    )
    .join("")
  return `<table class="tf"><thead><tr><th>Pernyataan</th><th>B</th><th>S</th></tr></thead><tbody>${rows}</tbody></table>`
}

function questionBodyHtml(q: ExportExam["questions"][number]): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (mcq) => `<div class="options">${optionsHtml(mcq.options)}</div>`),
    Match.tag("mcq_multi", (mcq) => `<div class="options">${optionsHtml(mcq.options)}</div>`),
    Match.tag("true_false", (tf) => trueFalseTableHtml(tf.statements)),
    Match.exhaustive
  )
}

function soalSectionHtml(exam: ExportExam): string {
  const instructions = exam.instructions
    ? `<div class="petunjuk"><p><strong>PETUNJUK PENGERJAAN:</strong></p><ol>${
      instructionLines(exam)
        .map((l) => `<li>${escapeHtml(l)}</li>`)
        .join("")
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

function mcqBubblesHtml(number: number): string {
  const bubbles = MCQ_OPTION_LETTERS.map((letter) => `<span class="bubble">${letter.toUpperCase()}</span>`).join("")
  return `<div class="lj-row"><span class="num">${number}.</span>${bubbles}</div>`
}

function trueFalseBubblesHtml(number: number, count: number): string {
  const rows = Array.from(
    { length: count },
    (_, i) => `<tr><td>${i + 1}</td><td class="bs">○</td><td class="bs">○</td></tr>`
  ).join("")
  return `<div class="lj-row"><span class="num">${number}.</span><table class="tf lj-tf"><thead><tr><th>Pernyataan</th><th>B</th><th>S</th></tr></thead><tbody>${rows}</tbody></table></div>`
}

function answerColumnHtml(questions: ReadonlyArray<ExportExam["questions"][number]>): string {
  const rows = questions.map((q) =>
    Match.value(q).pipe(
      Match.tag("mcq_single", (mcq) => mcqBubblesHtml(mcq.number)),
      Match.tag("mcq_multi", (mcq) => mcqBubblesHtml(mcq.number)),
      Match.tag("true_false", (tf) => trueFalseBubblesHtml(tf.number, tf.statements.length)),
      Match.exhaustive
    )
  ).join("")
  return `<div>${rows}</div>`
}

function lembarJawabanSectionHtml(exam: ExportExam): string {
  const grade = escapeHtml(String(exam.grade))
  const topics = exam.topics.join(" · ")
  return [
    `<section class="paper page-break">`,
    `<div class="kop"><p class="school">${escapeHtml(examKop(exam).name)}</p><p class="title">LEMBAR JAWABAN</p>`,
    `<p class="sub">${escapeHtml(kopLabelFor(examTypeOf(exam)))} · ${
      escapeHtml(subjectLabel(exam))
    } — Kelas ${grade} SD</p>`,
    topics ? `<p class="sub">${escapeHtml(topics)}</p>` : "",
    `</div><table class="meta">`,
    `<tr><td>Nama : ............................................</td><td>Tahun Pelajaran : ${
      escapeHtml(exam.academicYear || "____/____")
    }</td></tr>`,
    `<tr><td>No. Absen : ......................................</td><td>Hari/Tanggal : ${
      escapeHtml(examDateLabel(exam))
    }</td></tr>`,
    `<tr><td>Kelas : ${grade} SD</td><td>Waktu : ${escapeHtml(String(exam.durationMinutes || 60))} menit</td></tr>`,
    `</table>`,
    `<div class="lj-grid">${answerColumns(exam.questions).map((column) => answerColumnHtml(column)).join("")}</div>`,
    `<div class="lj-grid lj-sign"><p>Tanda Tangan Siswa</p><p>Tanda Tangan Guru</p></div>`,
    `<p class="lj-score">Nilai: ________ / ${TOTAL_POINTS}</p>`,
    `</section>`
  ].join("")
}

function correctLabel(q: ExportExam["questions"][number]): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (mcq) => mcq.correct.toUpperCase()),
    Match.tag("mcq_multi", (mcq) => mcq.correct.map((l) => l.toUpperCase()).join(", ")),
    Match.tag("true_false", (tf) => tf.statements.map((s) => (s.answer ? "B" : "S")).join(", ")),
    Match.exhaustive
  )
}

function kunciSectionHtml(exam: ExportExam): string {
  const cells = exam.questions
    .map(
      (q) =>
        `<div class="kunci-cell"><span class="num">${q.number}.</span><span class="ans">${
          escapeHtml(
            correctLabel(q)
          )
        }</span></div>`
    )
    .join("")
  return `<section class="paper page-break"><div class="center"><p class="title">KUNCI JAWABAN</p><p class="sub">${
    escapeHtml(
      kopLabelFor(examTypeOf(exam))
    )
  } ${escapeHtml(subjectLabel(exam))} — Kelas ${
    escapeHtml(String(exam.grade))
  } SD</p></div><div class="kunci-grid">${cells}</div><div class="skor"><p>Setiap jawaban benar bernilai <strong>${
    pointsPerQuestion(exam.questions.length)
  } poin</strong>.</p><p><strong>Total: ${totalPoints(exam.questions.length)} poin</strong></p></div></section>`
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
  const md = exam.discussionMd
  const body = md
    ? `<div class="prose">${markdownHtml(md)}</div>`
    : `<p class="muted">Pembahasan belum dibuat untuk ujian ini.</p>`
  return `<section class="paper page-break"><div class="center"><p class="title">PEMBAHASAN</p></div>${body}</section>`
}

function htmlTypeLabel(q: ExportExam["questions"][number]): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", () => "Pilihan ganda"),
    Match.tag("mcq_multi", () => "Pilihan ganda kompleks"),
    Match.tag("true_false", () => "Benar/Salah"),
    Match.exhaustive
  )
}

function htmlCorrectLabel(q: ExportExam["questions"][number]): string {
  return Match.value(q).pipe(
    Match.tag("mcq_single", (mcq) => mcq.correct.toUpperCase()),
    Match.tag("mcq_multi", (mcq) => mcq.correct.map((letter) => letter.toUpperCase()).join(", ")),
    Match.tag("true_false", (tf) => tf.statements.map((statement) => (statement.answer ? "B" : "S")).join(", ")),
    Match.exhaustive
  )
}

function sheetTableHtml(
  title: string,
  exam: ExportExam,
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>
): string {
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")
  const body = rows.map((row) =>
    `<tr>${
      row.map((cell, i) => i === 1 ? `<td class="stem">${renderMathText(cell)}</td>` : `<td>${escapeHtml(cell)}</td>`)
        .join("")
    }</tr>`
  ).join("")
  return `<section class="paper page-break"><div class="center"><p class="title">${escapeHtml(title)}</p><p>${
    escapeHtml(subjectLabel(exam))
  } — Kelas ${exam.grade} SD</p></div><table class="sheet"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`
}

function kisiKisiSectionHtml(exam: ExportExam): string {
  const rows = exam.questions.map((q) => [
    String(q.number),
    q.text,
    htmlTypeLabel(q),
    q.difficulty ?? "",
    q.topic ?? ""
  ])
  return sheetTableHtml("KISI-KISI", exam, ["No", "Soal", "Tipe", "Level", "Topik"], rows)
}

function kartuSoalSectionHtml(exam: ExportExam): string {
  const rows = exam.questions.map((q) => [String(q.number), q.text, htmlCorrectLabel(q)])
  return sheetTableHtml("KARTU SOAL", exam, ["No", "Soal", "Kunci"], rows)
}

function variantSection(exam: ExportExam, variant: ExportVariant): string {
  return Match.value(variant).pipe(
    Match.when("soal", () => soalSectionHtml(exam)),
    Match.when("lembar_jawaban", () => lembarJawabanSectionHtml(exam)),
    Match.when("soal_lembar_jawaban", () => soalSectionHtml(exam) + lembarJawabanSectionHtml(exam)),
    Match.when("kunci", () => kunciSectionHtml(exam)),
    Match.when("pembahasan", () => pembahasanSectionHtml(exam)),
    Match.when("kisi_kisi", () => kisiKisiSectionHtml(exam)),
    Match.when("kartu_soal", () => kartuSoalSectionHtml(exam)),
    Match.exhaustive
  )
}

/**
 * Renders a self-contained HTML document for headless Chromium PDF export.
 * Pure (string in → string out) so the renderer is swappable and unit-testable.
 */
export function renderExamHtml(exam: ExportExam, variant: ExportVariant): string {
  const section = variantSection(exam, variant)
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
