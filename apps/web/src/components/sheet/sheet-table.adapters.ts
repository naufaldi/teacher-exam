import { type BankSheet, displayExamTitle, type Exam, type PublicBankSheet } from "@teacher-exam/shared"
import type { SheetTableRow } from "./sheet-table.types.js"

const common = ({ examType, grade, id, subject, subjectLabel, title, topics }: Exam | BankSheet | PublicBankSheet) => ({
  id,
  title: displayExamTitle(title),
  subject,
  subjectLabel,
  grade,
  topics,
  examType
})

export const examToSheetRow = (exam: Exam): SheetTableRow => ({
  ...common(exam),
  date: exam.createdAt,
  questionCount: exam.questionCount ?? null,
  status: exam.status,
  reviewMode: exam.reviewMode
})

export const bankSheetToSheetRow = (sheet: BankSheet | PublicBankSheet): SheetTableRow => ({
  ...common(sheet),
  date: sheet.bankedAt,
  questionCount: sheet.questionCount,
  status: "final",
  isPublic: sheet.isPublic,
  ...("authorName" in sheet ? { authorName: sheet.authorName } : {})
})
