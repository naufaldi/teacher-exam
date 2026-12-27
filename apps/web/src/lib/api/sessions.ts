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
import { Either, type Schema } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { apiFetchEither, decodeEither } from "./core.js"

async function fetchDecoded<A, I>(
  schema: Schema.Schema<A, I>,
  path: string,
  init?: RequestInit
): Promise<Either.Either<A, ApiClientFailure>> {
  const raw = await apiFetchEither<unknown>(path, init)
  if (Either.isLeft(raw)) return raw as Either.Either<A, ApiClientFailure>
  return decodeEither(schema, raw.right)
}

export const sessionsApi = {
  create: (examId: string, input: CreateSessionInput): Promise<Either.Either<ExamSession, ApiClientFailure>> =>
    fetchDecoded(ExamSessionSchema, `/exams/${examId}/sessions`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  listByExam: (examId: string): Promise<Either.Either<TeacherSessionListResponse, ApiClientFailure>> =>
    fetchDecoded(TeacherSessionListResponseSchema, `/exams/${examId}/sessions`),
  monitor: (sessionId: string): Promise<Either.Either<SessionMonitorResponse, ApiClientFailure>> =>
    fetchDecoded(SessionMonitorResponseSchema, `/sessions/${sessionId}/monitor`),
  close: (sessionId: string): Promise<Either.Either<TeacherSessionSummary, ApiClientFailure>> =>
    fetchDecoded(TeacherSessionSummarySchema, `/sessions/${sessionId}/close`, { method: "POST" }),
  public: {
    get: async (
      code: string
    ): Promise<Either.Either<SessionDetailResponse, ApiClientFailure>> => {
      const raw = await apiFetchEither<unknown>(`/sessions/${code}`)
      if (Either.isLeft(raw)) {
        return raw as Either.Either<SessionDetailResponse, ApiClientFailure>
      }
      return decodeEither(SessionDetailResponseSchema, raw.right)
    },
    start: async (
      code: string,
      input: StartSessionInput
    ): Promise<Either.Either<SessionAttempt, ApiClientFailure>> => {
      const raw = await apiFetchEither<unknown>(`/sessions/${code}/start`, {
        method: "POST",
        body: JSON.stringify(input)
      })
      if (Either.isLeft(raw)) {
        return raw as Either.Either<SessionAttempt, ApiClientFailure>
      }
      return decodeEither(SessionAttemptSchema, raw.right)
    },
    saveAnswers: async (
      code: string,
      input: SaveSessionAnswersInput
    ): Promise<Either.Either<SaveSessionAnswersResponse, ApiClientFailure>> => {
      const raw = await apiFetchEither<unknown>(`/sessions/${code}/answers`, {
        method: "PUT",
        body: JSON.stringify(input)
      })
      if (Either.isLeft(raw)) {
        return raw as Either.Either<SaveSessionAnswersResponse, ApiClientFailure>
      }
      return decodeEither(SaveSessionAnswersResponseSchema, raw.right)
    },
    submit: async (
      code: string,
      input: SubmitSessionInput
    ): Promise<Either.Either<SubmitSessionResponse, ApiClientFailure>> => {
      const raw = await apiFetchEither<unknown>(`/sessions/${code}/submit`, {
        method: "POST",
        body: JSON.stringify(input)
      })
      if (Either.isLeft(raw)) {
        return raw as Either.Either<SubmitSessionResponse, ApiClientFailure>
      }
      return decodeEither(SubmitSessionResponseSchema, raw.right)
    }
  }
}
