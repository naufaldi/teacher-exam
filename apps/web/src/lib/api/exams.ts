import type {
  ExamDetailResponse,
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
import { Either, Schema } from "effect"
import { ApiClientError, type ApiClientFailure, NetworkClientError } from "../api-errors.js"
import { API_BASE, apiFetchEither, decodeEither, downloadExport, fetchDecoded } from "./core.js"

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
  streamDiscussion: async (
    id: string,
    onDone: (exam: ExamDetailResponse) => void,
    onError: (message: string) => void
  ): Promise<Either.Either<void, ApiClientFailure>> => {
    let response: Response
    try {
      response = await fetch(`${API_BASE}/exams/${id}/discussion`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Length": "0" }
      })
    } catch {
      return Either.left(new NetworkClientError({ message: "Failed to fetch" }))
    }

    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => ({})) as { message?: string; error?: string }
      const message = body.message ?? body.error ?? `Request failed (${response.status})`
      onError(message)
      return Either.left(
        new ApiClientError({
          message,
          code: "DISCUSSION_ERROR",
          status: response.status
        })
      )
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split("\n\n")
        buffer = parts.pop() ?? ""
        for (const part of parts) {
          if (!part.trim()) continue
          let eventType = ""
          let data = ""
          for (const line of part.split("\n")) {
            if (line.startsWith("event: ")) eventType = line.slice(7)
            else if (line.startsWith("data: ")) data = line.slice(6)
          }
          if (eventType === "done") {
            const decoded = decodeEither(ExamWithQuestionsSchema, JSON.parse(data))
            if (Either.isLeft(decoded)) {
              return Either.left(decoded.left)
            }
            onDone(decoded.right as ExamDetailResponse)
            return Either.right(undefined)
          }
          if (eventType === "error") {
            const err = JSON.parse(data) as { message: string }
            onError(err.message)
            return Either.left(
              new ApiClientError({
                message: err.message,
                code: "DISCUSSION_STREAM_ERROR",
                status: 500
              })
            )
          }
        }
      }
    } catch {
      return Either.left(new NetworkClientError({ message: "Failed to fetch" }))
    }
    return Either.right(undefined)
  }
}
