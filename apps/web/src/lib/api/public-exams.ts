import { type ExportFormat, type ExportVariant, PublicExamWithQuestionsSchema } from "@teacher-exam/shared"
import { downloadExport, fetchDecoded } from "./core.js"

export const publicExamsApi = {
  get: (slug: string) => fetchDecoded(`/public/exams/${slug}`, PublicExamWithQuestionsSchema),
  export: (slug: string, format: ExportFormat, variant: ExportVariant) =>
    downloadExport(`/public/exams/${slug}/export?${new URLSearchParams({ format, variant })}`, `ujian.${format}`)
}
