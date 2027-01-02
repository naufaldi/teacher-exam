import type { Question } from "@teacher-exam/shared"
import { matchQuestion, questionCorrectLabel } from "../../lib/question-render.js"
import { MathText } from "../math-text.js"
import { PaperFrame } from "./exam-sheet-sections.js"

type ExamTableSheet = {
  grade: number
  questions: ReadonlyArray<Question>
  subjectLabel: string
}

const CELL = "border border-black/40 px-2 py-1 text-left align-top"

function typeLabel(q: Question): string {
  return matchQuestion(q, {
    mcq_single: () => "Pilihan ganda",
    mcq_multi: () => "Pilihan ganda kompleks",
    true_false: () => "Benar/Salah"
  })
}

const TABLES = {
  kisi: {
    title: "KISI-KISI",
    headers: ["Tipe", "Level", "Topik"],
    cells: (q: Question) => [typeLabel(q), q.difficulty ?? "", q.topic ?? ""]
  },
  kartu: {
    title: "KARTU SOAL",
    headers: ["Kunci"],
    cells: (q: Question) => [questionCorrectLabel(q)]
  }
}

/** Kisi-kisi or kartu soal table with the same columns as the server export. */
function ExamTableSection({ grade, kind, questions, subjectLabel }: ExamTableSheet & { kind: keyof typeof TABLES }) {
  const table = TABLES[kind]
  return (
    <div data-print-section={kind}>
      <PaperFrame>
        <div className="text-center border-b-2 border-black pb-3 mb-5">
          <p className="text-base font-bold uppercase">{table.title}</p>
          <p className="text-sm mt-1">{`${subjectLabel} — Kelas ${grade} SD`}</p>
        </div>
        <table className="w-full text-[12px] border-collapse">
          <thead>
            <tr>
              {["No", "Soal", ...table.headers].map((header) => <th key={header} className={CELL}>{header}</th>)}
            </tr>
          </thead>
          <tbody>
            {questions.map((q) => (
              <tr key={q.id} className="break-inside-avoid">
                <td className={CELL}>{q.number}</td>
                <td className={`${CELL} whitespace-pre-line`}>
                  <MathText text={q.text} />
                </td>
                {table.cells(q).map((cell, i) => <td key={i} className={CELL}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </PaperFrame>
    </div>
  )
}

export { ExamTableSection }
export type { ExamTableSheet }
