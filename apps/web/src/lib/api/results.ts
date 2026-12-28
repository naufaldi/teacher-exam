import type { GradeSessionResponse, SessionResult, SessionResultsResponse } from "@teacher-exam/shared"
import { GradeSessionResponseSchema, SessionResultSchema, SessionResultsResponseSchema } from "@teacher-exam/shared"
import type { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { fetchDecoded } from "./core.js"

export const resultsApi = {
  gradeSession: (
    sessionId: string
  ): Promise<Either.Either<GradeSessionResponse, ApiClientFailure>> =>
    fetchDecoded(`/sessions/${sessionId}/grade`, GradeSessionResponseSchema, { method: "POST" }),
  listByExam: (
    examId: string
  ): Promise<Either.Either<SessionResultsResponse, ApiClientFailure>> =>
    fetchDecoded(`/exams/${examId}/results`, SessionResultsResponseSchema),
  list: (
    sessionId: string
  ): Promise<Either.Either<SessionResultsResponse, ApiClientFailure>> =>
    fetchDecoded(`/sessions/${sessionId}/results`, SessionResultsResponseSchema),
  get: (id: string): Promise<Either.Either<SessionResult, ApiClientFailure>> =>
    fetchDecoded(`/results/${id}`, SessionResultSchema)
}
