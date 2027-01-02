import {
  type CreateSessionInput,
  ExamSessionSchema,
  type SaveSessionAnswersInput,
  SaveSessionAnswersResponseSchema,
  SessionAttemptSchema,
  SessionDetailResponseSchema,
  SessionMonitorResponseSchema,
  type StartSessionInput,
  type SubmitSessionInput,
  SubmitSessionResponseSchema,
  TeacherSessionListResponseSchema,
  TeacherSessionSummarySchema
} from "@teacher-exam/shared"
import { fetchDecoded, jsonBody } from "./core.js"

export const sessionsApi = {
  create: (examId: string, input: CreateSessionInput) =>
    fetchDecoded(`/exams/${examId}/sessions`, ExamSessionSchema, jsonBody("POST", input)),
  listByExam: (examId: string) => fetchDecoded(`/exams/${examId}/sessions`, TeacherSessionListResponseSchema),
  monitor: (sessionId: string) => fetchDecoded(`/sessions/${sessionId}/monitor`, SessionMonitorResponseSchema),
  close: (sessionId: string) =>
    fetchDecoded(`/sessions/${sessionId}/close`, TeacherSessionSummarySchema, { method: "POST" }),
  public: {
    get: (code: string) => fetchDecoded(`/sessions/${code}`, SessionDetailResponseSchema),
    start: (code: string, input: StartSessionInput) =>
      fetchDecoded(`/sessions/${code}/start`, SessionAttemptSchema, jsonBody("POST", input)),
    saveAnswers: (code: string, input: SaveSessionAnswersInput) =>
      fetchDecoded(`/sessions/${code}/answers`, SaveSessionAnswersResponseSchema, jsonBody("PUT", input)),
    submit: (code: string, input: SubmitSessionInput) =>
      fetchDecoded(`/sessions/${code}/submit`, SubmitSessionResponseSchema, jsonBody("POST", input))
  }
}
