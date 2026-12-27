import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import {
  ApiBadRequest,
  ApiConflict,
  ApiDatabaseError,
  ApiExamNotFinal,
  ApiNotFound,
  ApiSessionUnavailable
} from "../errors/http"
import { CurrentUser } from "../middleware/auth"
import { SessionService } from "../services/session-service"

export const SessionsLive = HttpApiBuilder.group(
  TeacherExamApi,
  "sessions",
  (handlers) =>
    handlers
      .handle("createSession", ({ path, payload }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* SessionService
          return yield* service.createSession(userId, path.id, payload)
        }).pipe(
          Effect.catchTags({
            ExamNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Exam ${e.examId} not found`, code: "NOT_FOUND" })),
            ExamNotFinalError: (e) =>
              Effect.fail(
                new ApiExamNotFinal({ error: `Exam ${e.examId} is not final`, code: "EXAM_NOT_FINAL" })
              ),
            ClassNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Class ${e.classId} not found`, code: "NOT_FOUND" })),
            SessionWindowInvalidError: (e) => Effect.fail(new ApiBadRequest({ error: e.reason, code: "BAD_REQUEST" })),
            SessionSaveError: (e) =>
              Effect.fail(
                new ApiDatabaseError({
                  error: `Session save failed: ${String(e.cause)}`,
                  code: "DATABASE_ERROR"
                })
              )
          })
        ))
      .handle("listExamSessions", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* SessionService
          return yield* service.listExamSessions(userId, path.id)
        }).pipe(
          Effect.catchTags({
            ExamNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Exam ${e.examId} not found`, code: "NOT_FOUND" }))
          })
        ))
      .handle("getSessionMonitor", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* SessionService
          return yield* service.getSessionMonitor(userId, path.sessionId)
        }).pipe(
          Effect.catchTags({
            TeacherSessionNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Session ${e.sessionId} not found`, code: "NOT_FOUND" }))
          })
        ))
      .handle("closeSession", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* SessionService
          return yield* service.closeSession(userId, path.sessionId)
        }).pipe(
          Effect.catchTags({
            TeacherSessionNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Session ${e.sessionId} not found`, code: "NOT_FOUND" }))
          })
        ))
)

export const PublicSessionsLive = HttpApiBuilder.group(
  TeacherExamApi,
  "publicSessions",
  (handlers) =>
    handlers
      .handle("getPublicSession", ({ path }) =>
        Effect.gen(function*() {
          const service = yield* SessionService
          const detail = yield* service.getPublicSession(path.code)
          if (detail === null) {
            return yield* Effect.fail(
              new ApiNotFound({ error: "Session not found", code: "NOT_FOUND" })
            )
          }
          return detail
        }))
      .handle("startSession", ({ path, payload }) =>
        Effect.gen(function*() {
          const service = yield* SessionService
          return yield* service.startSession(path.code, payload)
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Session ${e.code} not found`, code: "NOT_FOUND" })),
            SessionStudentNotFoundError: () =>
              Effect.fail(new ApiNotFound({ error: "Enrollment not found", code: "NOT_FOUND" })),
            SessionNotOpenError: () =>
              Effect.fail(new ApiSessionUnavailable({ error: "Sesi ujian belum dibuka", code: "SESSION_NOT_OPEN" })),
            SessionClosedError: () =>
              Effect.fail(new ApiSessionUnavailable({ error: "Sesi ujian sudah ditutup", code: "SESSION_CLOSED" })),
            SessionSaveError: (e) =>
              Effect.fail(
                new ApiBadRequest({
                  error: `Enroll failed: ${String(e.cause)}`,
                  code: "BAD_REQUEST"
                })
              )
          })
        ))
      .handle("saveSessionAnswers", ({ path, payload }) =>
        Effect.gen(function*() {
          const service = yield* SessionService
          const saved = yield* service.saveAnswers(path.code, payload)
          return { ok: true, savedAt: saved.savedAt }
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Session ${e.code} not found`, code: "NOT_FOUND" })),
            SessionStudentNotFoundError: () =>
              Effect.fail(new ApiNotFound({ error: "Enrollment not found", code: "NOT_FOUND" })),
            SessionAlreadySubmittedError: () => Effect.fail(new ApiConflict({ error: "Session already submitted" })),
            SessionClosedError: () =>
              Effect.fail(new ApiSessionUnavailable({ error: "Sesi ujian sudah ditutup", code: "SESSION_CLOSED" }))
          })
        ))
      .handle("submitSession", ({ path, payload }) =>
        Effect.gen(function*() {
          const service = yield* SessionService
          yield* service.submitSession(path.code, payload)
          return { ok: true }
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) =>
              Effect.fail(new ApiNotFound({ error: `Session ${e.code} not found`, code: "NOT_FOUND" })),
            SessionStudentNotFoundError: () =>
              Effect.fail(new ApiNotFound({ error: "Enrollment not found", code: "NOT_FOUND" })),
            SessionAlreadySubmittedError: () => Effect.fail(new ApiConflict({ error: "Session already submitted" })),
            SessionClosedError: () =>
              Effect.fail(new ApiSessionUnavailable({ error: "Sesi ujian sudah ditutup", code: "SESSION_CLOSED" }))
          })
        ))
)
