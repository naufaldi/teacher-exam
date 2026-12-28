import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { ApiExamNotFinal, ApiSessionUnavailable } from "../errors/http"
import { CurrentUser } from "../middleware/auth"
import { type ExamNotFinalError, SessionService } from "../services/session-service"
import { badRequest, conflict, databaseError, notFound } from "./http-errors"

const sessionNotOpen = () =>
  Effect.fail(new ApiSessionUnavailable({ error: "Sesi ujian belum dibuka", code: "SESSION_NOT_OPEN" }))
const sessionClosed = () =>
  Effect.fail(new ApiSessionUnavailable({ error: "Sesi ujian sudah ditutup", code: "SESSION_CLOSED" }))
const examNotFinal = (e: ExamNotFinalError) =>
  Effect.fail(new ApiExamNotFinal({ error: `Exam ${e.examId} is not final`, code: "EXAM_NOT_FINAL" }))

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
            ExamNotFoundError: (e) => notFound(`Exam ${e.examId} not found`),
            ExamNotFinalError: (e) => examNotFinal(e),
            ClassNotFoundError: (e) => notFound(`Class ${e.classId} not found`),
            SessionWindowInvalidError: (e) => badRequest(e.reason),
            SessionSaveError: (e) => databaseError(`Session save failed: ${String(e.cause)}`)
          })
        ))
      .handle("listExamSessions", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* SessionService
          return yield* service.listExamSessions(userId, path.id)
        }).pipe(Effect.catchTag("ExamNotFoundError", (e) => notFound(`Exam ${e.examId} not found`))))
      .handle("getSessionMonitor", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* SessionService
          return yield* service.getSessionMonitor(userId, path.sessionId)
        }).pipe(Effect.catchTag("TeacherSessionNotFoundError", (e) => notFound(`Session ${e.sessionId} not found`))))
      .handle("closeSession", ({ path }) =>
        Effect.gen(function*() {
          const { userId } = yield* CurrentUser
          const service = yield* SessionService
          return yield* service.closeSession(userId, path.sessionId)
        }).pipe(Effect.catchTag("TeacherSessionNotFoundError", (e) => notFound(`Session ${e.sessionId} not found`))))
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
          if (detail === null) return yield* notFound("Session not found")
          return detail
        }))
      .handle("startSession", ({ path, payload }) =>
        Effect.gen(function*() {
          const service = yield* SessionService
          return yield* service.startSession(path.code, payload)
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) => notFound(`Session ${e.code} not found`),
            SessionStudentNotFoundError: () => notFound("Enrollment not found"),
            SessionNotOpenError: () => sessionNotOpen(),
            SessionClosedError: () => sessionClosed(),
            SessionSaveError: (e) => badRequest(`Enroll failed: ${String(e.cause)}`)
          })
        ))
      .handle("saveSessionAnswers", ({ path, payload }) =>
        Effect.gen(function*() {
          const service = yield* SessionService
          const saved = yield* service.saveAnswers(path.code, payload)
          return { ok: true, savedAt: saved.savedAt }
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) => notFound(`Session ${e.code} not found`),
            SessionStudentNotFoundError: () => notFound("Enrollment not found"),
            SessionAlreadySubmittedError: () => conflict("Session already submitted"),
            SessionClosedError: () => sessionClosed()
          })
        ))
      .handle("submitSession", ({ path, payload }) =>
        Effect.gen(function*() {
          const service = yield* SessionService
          yield* service.submitSession(path.code, payload)
          return { ok: true }
        }).pipe(
          Effect.catchTags({
            SessionNotFoundError: (e) => notFound(`Session ${e.code} not found`),
            SessionStudentNotFoundError: () => notFound("Enrollment not found"),
            SessionAlreadySubmittedError: () => conflict("Session already submitted"),
            SessionClosedError: () => sessionClosed()
          })
        ))
)
