import {
  type ExamWithQuestions,
  formatExamDateLabel,
  kopLabelFor,
  MCQ_OPTION_LETTERS,
  pointsPerQuestion,
  type PublicExamWithQuestions,
  type Question,
  QUESTION_TYPE_LABELS,
  questionCorrectLabel,
  resolveExamSubjectLabel,
  resolveHeaderKop,
  type SchoolKop,
  TOTAL_POINTS,
  totalPoints
} from "@teacher-exam/shared"

export type ExportExam = ExamWithQuestions | PublicExamWithQuestions

export type SheetTable = {
  readonly title: string
  readonly headers: ReadonlyArray<string>
  readonly rows: ReadonlyArray<ReadonlyArray<string>>
}

export const ANSWER_LETTERS = MCQ_OPTION_LETTERS.map((letter) => letter.toUpperCase())
export const SCORE_LINE = `Nilai: ________ / ${TOTAL_POINTS}`
export const NO_DISCUSSION = "Pembahasan belum dibuat untuk ujian ini."

/** Exam date for the sheet header, or a blank line to fill in. */
function examDateLabel(exam: ExportExam): string {
  const stored = exam.examDate?.trim() ?? ""
  return stored.length > 0 ? formatExamDateLabel(stored) : "......................"
}

/** Non-empty instruction lines. */
export function instructionLines(exam: ExportExam): Array<string> {
  return (exam.instructions ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "")
}

/** School header for the sheet. */
function examKop(exam: ExportExam): SchoolKop {
  return resolveHeaderKop({
    schoolName: exam.schoolName,
    kop: Object.hasOwn(exam, "kop") ? Reflect.get(exam, "kop") : undefined
  })
}

/** Unescaped header text shared by every export format. */
export function sheetHeader(exam: ExportExam) {
  const type = kopLabelFor(exam.examType)
  const subject = resolveExamSubjectLabel(exam)
  const subjectLine = `${subject} — Kelas ${exam.grade} SD`
  return {
    kop: examKop(exam),
    type,
    subject,
    subjectLine,
    topics: exam.topics.join(" · "),
    title: `${type} Tahun Pelajaran ${exam.academicYear ?? "____/____"}`,
    answerSheetSubtitle: `${type} · ${subjectLine}`,
    answerSheetYear: `Tahun Pelajaran : ${exam.academicYear || "____/____"}`,
    date: `Hari/Tanggal : ${examDateLabel(exam)}`,
    grade: `Kelas : ${exam.grade} SD`,
    duration: `Waktu : ${exam.durationMinutes ?? 60} menit`,
    answerSheetDuration: `Waktu : ${exam.durationMinutes || 60} menit`
  }
}

/** Scoring lines printed under the answer key. */
export function scoringLines(exam: ExportExam) {
  return {
    lead: "Setiap jawaban benar bernilai ",
    each: `${pointsPerQuestion(exam.questions.length)} poin`,
    total: `Total: ${totalPoints(exam.questions.length)} poin`
  }
}

/** Splits questions into the two columns of the lembar jawaban. */
export function answerColumns(questions: ReadonlyArray<Question>): [Array<Question>, Array<Question>] {
  const half = Math.ceil(questions.length / 2)
  return [questions.slice(0, half), questions.slice(half)]
}

/** Kisi-kisi table; the second column holds the stem. */
export function kisiKisiTable(exam: ExportExam): SheetTable {
  return {
    title: "KISI-KISI",
    headers: ["No", "Soal", "Tipe", "Level", "Topik"],
    rows: exam.questions.map((q) => [
      String(q.number),
      q.text,
      QUESTION_TYPE_LABELS[q._tag],
      q.difficulty ?? "",
      q.topic ?? ""
    ])
  }
}

/** Kartu soal table; the second column holds the stem. */
export function kartuSoalTable(exam: ExportExam): SheetTable {
  return {
    title: "KARTU SOAL",
    headers: ["No", "Soal", "Kunci"],
    rows: exam.questions.map((q) => [String(q.number), q.text, questionCorrectLabel(q)])
  }
}
