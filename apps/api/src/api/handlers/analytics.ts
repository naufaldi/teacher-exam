import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { CurrentUser } from "../middleware/auth"
import { AnalyticsService } from "../services/analytics-service"
import { forbidden, notFound } from "./http-errors"

export const AnalyticsLive = HttpApiBuilder.group(
  TeacherExamApi,
  "analytics",
  (handlers) =>
    handlers
      .handle("getExamAnalytics", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* AnalyticsService
          return yield* service.getExamAnalytics(userId, path.id)
        }).pipe(
          Effect.catchTags({
            ExamNotFoundError: (e) => notFound(`Exam ${e.examId} not found`),
            ExamForbiddenError: (e) => forbidden(`Exam ${e.examId} not owned`)
          })
        ))
      .handle("getClassAnalytics", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* AnalyticsService
          return yield* service.getClassAnalytics(userId, path.id)
        }).pipe(
          Effect.catchTags({
            ClassNotFoundError: (e) => notFound(`Class ${e.classId} not found`),
            ClassForbiddenError: (e) => forbidden(`Class ${e.classId} not owned`)
          })
        ))
)
