import type { CreateQuestionInput, QuestionId } from "@teacher-exam/shared"
import { ExamWithQuestionsSchema } from "@teacher-exam/shared"
import { fetchDecoded } from "./core.js"

/** Endpoints that change which questions a draft sheet holds; each returns the renumbered sheet. */
export const questionComposeApi = {
  add: (examId: string, body: CreateQuestionInput) =>
    fetchDecoded(`/exams/${examId}/questions`, ExamWithQuestionsSchema, {
      method: "POST",
      body: JSON.stringify(body)
    }),
  remove: (id: string) => fetchDecoded(`/questions/${id}`, ExamWithQuestionsSchema, { method: "DELETE" }),
  reorder: (examId: string, questionIds: ReadonlyArray<QuestionId>) =>
    fetchDecoded(`/exams/${examId}/questions/order`, ExamWithQuestionsSchema, {
      method: "PUT",
      body: JSON.stringify({ questionIds })
    })
}
