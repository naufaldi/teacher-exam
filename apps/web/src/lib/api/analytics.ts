import { ClassAnalyticsResponseSchema, ExamAnalyticsResponseSchema } from "@teacher-exam/shared"
import { fetchDecoded } from "./core.js"

export const analyticsApi = {
  getByExam: (examId: string) => fetchDecoded(`/analytics/exams/${examId}`, ExamAnalyticsResponseSchema),
  getByClass: (classId: string) => fetchDecoded(`/analytics/classes/${classId}`, ClassAnalyticsResponseSchema)
}
