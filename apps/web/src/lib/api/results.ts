import { GradeSessionResponseSchema, SessionResultSchema, SessionResultsResponseSchema } from "@teacher-exam/shared"
import { fetchDecoded } from "./core.js"

export const resultsApi = {
  gradeSession: (sessionId: string) =>
    fetchDecoded(`/sessions/${sessionId}/grade`, GradeSessionResponseSchema, { method: "POST" }),
  listByExam: (examId: string) => fetchDecoded(`/exams/${examId}/results`, SessionResultsResponseSchema),
  list: (sessionId: string) => fetchDecoded(`/sessions/${sessionId}/results`, SessionResultsResponseSchema),
  get: (id: string) => fetchDecoded(`/results/${id}`, SessionResultSchema)
}
