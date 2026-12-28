import type {
  CreateSessionInput,
  ExamSession,
  SaveSessionAnswersInput,
  SaveSessionAnswersResponse,
  SessionAttempt,
  SessionDetailResponse,
  SessionMonitorResponse,
  StartSessionInput,
  SubmitSessionInput,
  SubmitSessionResponse,
  TeacherSessionListResponse,
  TeacherSessionSummary
} from "@teacher-exam/shared"
import {
  ExamSessionSchema,
  SaveSessionAnswersResponseSchema,
  SessionAttemptSchema,
  SessionDetailResponseSchema,
  SessionMonitorResponseSchema,
  SubmitSessionResponseSchema,
  TeacherSessionListResponseSchema,
  TeacherSessionSummarySchema
} from "@teacher-exam/shared"
import type { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { fetchDecoded } from "./core.js"

export const sessionsApi = {
  create: (examId: string, input: CreateSessionInput): Promise<Either.Either<ExamSession, ApiClientFailure>> =>
    fetchDecoded(`/exams/${examId}/sessions`, ExamSessionSchema, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  listByExam: (examId: string): Promise<Either.Either<TeacherSessionListResponse, ApiClientFailure>> =>
    fetchDecoded(`/exams/${examId}/sessions`, TeacherSessionListResponseSchema),
  monitor: (sessionId: string): Promise<Either.Either<SessionMonitorResponse, ApiClientFailure>> =>
    fetchDecoded(`/sessions/${sessionId}/monitor`, SessionMonitorResponseSchema),
  close: (sessionId: string): Promise<Either.Either<TeacherSessionSummary, ApiClientFailure>> =>
    fetchDecoded(`/sessions/${sessionId}/close`, TeacherSessionSummarySchema, { method: "POST" }),
  public: {
    get: (code: string): Promise<Either.Either<SessionDetailResponse, ApiClientFailure>> =>
      fetchDecoded(`/sessions/${code}`, SessionDetailResponseSchema),
    start: (
      code: string,
      input: StartSessionInput
    ): Promise<Either.Either<SessionAttempt, ApiClientFailure>> =>
      fetchDecoded(`/sessions/${code}/start`, SessionAttemptSchema, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    saveAnswers: (
      code: string,
      input: SaveSessionAnswersInput
    ): Promise<Either.Either<SaveSessionAnswersResponse, ApiClientFailure>> =>
      fetchDecoded(`/sessions/${code}/answers`, SaveSessionAnswersResponseSchema, {
        method: "PUT",
        body: JSON.stringify(input)
      }),
    submit: (
      code: string,
      input: SubmitSessionInput
    ): Promise<Either.Either<SubmitSessionResponse, ApiClientFailure>> =>
      fetchDecoded(`/sessions/${code}/submit`, SubmitSessionResponseSchema, {
        method: "POST",
        body: JSON.stringify(input)
      })
  }
}
