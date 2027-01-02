import type {
  ExamShareResponse,
  ExamWithQuestions,
  ExportFormat,
  ExportVariant,
  GenerateStreamResponse,
  UpdateExamInput
} from "@teacher-exam/shared"
import {
  ExamSchema,
  ExamShareResponseSchema,
  ExamWithQuestionsSchema,
  GenerateStreamResponseSchema
} from "@teacher-exam/shared"
import type { Either } from "effect"
import { Schema } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { apiFetchEither, downloadExport, fetchDecoded } from "./core.js"
import { saveDiscussion, streamDiscussion } from "./discussion.js"

export const examsApi = {
  list: () => fetchDecoded("/exams", Schema.Array(ExamSchema)),
  get: (id: string) => fetchDecoded(`/exams/${id}`, ExamWithQuestionsSchema),
  getForCorrection: (id: string) => fetchDecoded(`/exams/${id}?includeInvalid=true`, ExamWithQuestionsSchema),
  patch: (id: string, body: Partial<UpdateExamInput>) =>
    fetchDecoded(`/exams/${id}?excludeQuestions=true`, ExamSchema, {
      method: "PATCH",
      body: JSON.stringify(body)
    }),
  remove: (id: string) => apiFetchEither<void>(`/exams/${id}`, { method: "DELETE" }),
  duplicate: (id: string) => fetchDecoded(`/exams/${id}/duplicate`, ExamSchema, { method: "POST" }),
  share: (id: string): Promise<Either.Either<ExamShareResponse, ApiClientFailure>> =>
    fetchDecoded(`/exams/${id}/share`, ExamShareResponseSchema, { method: "POST" }),
  unshare: (id: string) => apiFetchEither<void>(`/exams/${id}/unshare`, { method: "POST" }),
  finalize: (id: string) => fetchDecoded(`/exams/${id}/finalize`, ExamWithQuestionsSchema, { method: "POST" }),
  validateCurriculum: (id: string): Promise<Either.Either<ExamWithQuestions, ApiClientFailure>> =>
    fetchDecoded(`/exams/${id}/validate-curriculum`, ExamWithQuestionsSchema, { method: "POST" }),
  pollGenerateStream: (
    examId: string
  ): Promise<Either.Either<GenerateStreamResponse, ApiClientFailure>> =>
    fetchDecoded(`/exams/${examId}/generate-stream`, GenerateStreamResponseSchema),
  generateDiscussion: (id: string) =>
    fetchDecoded(`/exams/${id}/discussion`, ExamWithQuestionsSchema, { method: "POST" }),
  export: (id: string, format: ExportFormat, variant: ExportVariant) => {
    const params = new URLSearchParams({ format, variant })
    return downloadExport(`/exams/${id}/export?${params.toString()}`, `ujian.${format}`)
  },
  streamDiscussion,
  saveDiscussion
}
