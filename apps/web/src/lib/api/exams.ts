import {
  ExamSchema,
  ExamShareResponseSchema,
  ExamWithQuestionsSchema,
  type ExportFormat,
  type ExportVariant,
  GenerateStreamResponseSchema,
  type UpdateExamInput
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { apiFetchEither, downloadExport, fetchDecoded, jsonBody } from "./core.js"
import { saveDiscussion, streamDiscussion } from "./discussion.js"

export const examsApi = {
  list: () => fetchDecoded("/exams", Schema.Array(ExamSchema)),
  get: (id: string) => fetchDecoded(`/exams/${id}`, ExamWithQuestionsSchema),
  getForCorrection: (id: string) => fetchDecoded(`/exams/${id}?includeInvalid=true`, ExamWithQuestionsSchema),
  patch: (id: string, body: Partial<UpdateExamInput>) =>
    fetchDecoded(`/exams/${id}?excludeQuestions=true`, ExamSchema, jsonBody("PATCH", body)),
  remove: (id: string) => apiFetchEither<void>(`/exams/${id}`, { method: "DELETE" }),
  duplicate: (id: string) => fetchDecoded(`/exams/${id}/duplicate`, ExamSchema, { method: "POST" }),
  share: (id: string) => fetchDecoded(`/exams/${id}/share`, ExamShareResponseSchema, { method: "POST" }),
  unshare: (id: string) => apiFetchEither<void>(`/exams/${id}/unshare`, { method: "POST" }),
  finalize: (id: string) => fetchDecoded(`/exams/${id}/finalize`, ExamWithQuestionsSchema, { method: "POST" }),
  validateCurriculum: (id: string) =>
    fetchDecoded(`/exams/${id}/validate-curriculum`, ExamWithQuestionsSchema, { method: "POST" }),
  pollGenerateStream: (examId: string) =>
    fetchDecoded(`/exams/${examId}/generate-stream`, GenerateStreamResponseSchema),
  export: (id: string, format: ExportFormat, variant: ExportVariant) =>
    downloadExport(`/exams/${id}/export?${new URLSearchParams({ format, variant })}`, `ujian.${format}`),
  streamDiscussion,
  saveDiscussion
}
