import { text } from "drizzle-orm/sqlite-core"

export const examSubjects = [
  "bahasa_indonesia",
  "pendidikan_pancasila",
  "ipas",
  "bahasa_inggris",
  "matematika"
] as const

export const examDifficulties = ["mudah", "sedang", "sulit", "campuran"] as const
export const reviewModes = ["fast", "slow"] as const
export const examStatuses = ["draft", "final"] as const
export const pdfUploadStatuses = ["uploaded", "processing", "ready", "failed"] as const
export const sourceModes = ["default", "pdf_guru", "combine"] as const
export const questionStatuses = ["pending", "accepted", "rejected"] as const
export const answers = ["a", "b", "c", "d"] as const
export const examSessionStatuses = ["scheduled", "open", "closed"] as const
export const gradedStatuses = ["auto", "manual", "pending"] as const
export const jobStatuses = ["queued", "running", "completed", "failed"] as const
export const chunkSources = ["corpus", "teacher_pdf"] as const
export const userRoles = ["teacher", "super_admin"] as const

export const examSubjectEnum = (name: string) => text(name, { enum: examSubjects })
export const examDifficultyEnum = (name: string) => text(name, { enum: examDifficulties })
export const reviewModeEnum = (name: string) => text(name, { enum: reviewModes })
export const examStatusEnum = (name: string) => text(name, { enum: examStatuses })
export const pdfUploadStatusEnum = (name: string) => text(name, { enum: pdfUploadStatuses })
export const sourceModeEnum = (name: string) => text(name, { enum: sourceModes })
export const questionStatusEnum = (name: string) => text(name, { enum: questionStatuses })
export const answerEnum = (name: string) => text(name, { enum: answers })
export const examSessionStatusEnum = (name: string) => text(name, { enum: examSessionStatuses })
export const gradedStatusEnum = (name: string) => text(name, { enum: gradedStatuses })
export const jobStatusEnum = (name: string) => text(name, { enum: jobStatuses })
export const chunkSourceEnum = (name: string) => text(name, { enum: chunkSources })
