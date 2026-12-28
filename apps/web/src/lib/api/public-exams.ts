import type { ExportFormat, ExportVariant, PublicExamDetailResponse } from "@teacher-exam/shared"
import { PublicExamWithQuestionsSchema } from "@teacher-exam/shared"
import type { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { downloadExport, fetchDecoded } from "./core.js"

export const publicExamsApi = {
  get: (slug: string): Promise<Either.Either<PublicExamDetailResponse, ApiClientFailure>> =>
    fetchDecoded(`/public/exams/${slug}`, PublicExamWithQuestionsSchema),
  export: (slug: string, format: ExportFormat, variant: ExportVariant) => {
    const params = new URLSearchParams({ format, variant })
    return downloadExport(`/public/exams/${slug}/export?${params.toString()}`, `ujian.${format}`)
  }
}
