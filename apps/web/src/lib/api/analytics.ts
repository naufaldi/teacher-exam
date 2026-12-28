import type { ClassAnalyticsResponse, ExamAnalyticsResponse } from "@teacher-exam/shared"
import { ClassAnalyticsResponseSchema, ExamAnalyticsResponseSchema } from "@teacher-exam/shared"
import type { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { fetchDecoded } from "./core.js"

export const analyticsApi = {
  getByExam: (
    examId: string
  ): Promise<Either.Either<ExamAnalyticsResponse, ApiClientFailure>> =>
    fetchDecoded(`/analytics/exams/${examId}`, ExamAnalyticsResponseSchema),
  getByClass: (
    classId: string
  ): Promise<Either.Either<ClassAnalyticsResponse, ApiClientFailure>> =>
    fetchDecoded(`/analytics/classes/${classId}`, ClassAnalyticsResponseSchema)
}
