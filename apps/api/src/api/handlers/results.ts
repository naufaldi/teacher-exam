import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { CurrentUser } from "../middleware/auth"
import { GradingService } from "../services/grading-service"
import { databaseError, forbidden, notFound } from "./http-errors"

export const ResultsLive = HttpApiBuilder.group(
  TeacherExamApi,
  "results",
  (handlers) =>
    handlers
      .handle("listResultsByExam", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* GradingService
          return yield* service.listResultsByExam(userId, path.id)
        }).pipe(Effect.catchTag("ExamNotFoundError", (e) => forbidden(`Exam ${e.examId} not owned`))))
      .handle("gradeSession", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* GradingService
          return yield* service.gradeSession(userId, path.sessionId)
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) => notFound(`Session ${e.sessionId} not found`),
            ExamNotFoundError: (e) => forbidden(`Exam ${e.examId} not owned`),
            GradingSaveError: (e) => databaseError(`Grading save failed: ${String(e.cause)}`)
          })
        ))
      .handle("listResults", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* GradingService
          return yield* service.listResults(userId, path.sessionId)
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) => notFound(`Session ${e.sessionId} not found`),
            ExamNotFoundError: (e) => forbidden(`Exam ${e.examId} not owned`)
          })
        ))
      .handle("getResult", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* GradingService
          return yield* service.getResult(userId, path.id)
        }).pipe(
          Effect.catchTags({
            ResultNotFoundError: (e) => notFound(`Result ${e.resultId} not found`),
            ExamNotFoundError: (e) => forbidden(`Exam ${e.examId} not owned`)
          })
        ))
      .handle("gradeResult", ({ path, payload }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* GradingService
          return yield* service.gradeResult(userId, path.id, payload)
        }).pipe(
          Effect.catchTags({
            ResultNotFoundError: (e) => notFound(`Result ${e.resultId} not found`),
            ExamNotFoundError: (e) => forbidden(`Exam ${e.examId} not owned`),
            GradingSaveError: (e) => databaseError(`Grading save failed: ${String(e.cause)}`)
          })
        ))
)
