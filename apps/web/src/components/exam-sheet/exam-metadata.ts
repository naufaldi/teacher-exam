import type { PublicExam, PublicExamWithQuestions } from "@teacher-exam/shared"

export type ExamSheetMetadata = {
  schoolName: string
  schoolAddress?: string
  schoolLogo?: string | null
  academicYear: string
  examType: string
  examDate: string
  durationMinutes: number
  instructions: string
}

type ExamMetadataSource = Pick<
  PublicExam,
  "schoolName" | "academicYear" | "examType" | "examDate" | "durationMinutes" | "instructions"
>

export function toExamSheetMetadata(exam: ExamMetadataSource): ExamSheetMetadata {
  return {
    schoolName: exam.schoolName ?? "",
    academicYear: exam.academicYear ?? "",
    examType: exam.examType,
    examDate: exam.examDate ?? "",
    durationMinutes: exam.durationMinutes ?? 60,
    instructions: exam.instructions ?? ""
  }
}

export function acceptedQuestions(exam: Pick<PublicExamWithQuestions, "questions">) {
  return exam.questions.filter((q) => q.status === "accepted")
}
