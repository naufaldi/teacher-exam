import * as HttpApiEndpoint from "@effect/platform/HttpApiEndpoint"
import * as HttpApiGroup from "@effect/platform/HttpApiGroup"
import * as HttpApiSchema from "@effect/platform/HttpApiSchema"
import {
  CreateSessionInputSchema,
  ExamSessionSchema,
  SaveSessionAnswersInputSchema,
  SaveSessionAnswersResponseSchema,
  SessionAttemptSchema,
  SessionDetailResponseSchema,
  SessionMonitorResponseSchema,
  StartSessionInputSchema,
  SubmitSessionInputSchema,
  SubmitSessionResponseSchema,
  TeacherSessionListResponseSchema,
  TeacherSessionSummarySchema
} from "@teacher-exam/shared"
import { Schema } from "effect"
import {
  ApiBadRequest,
  ApiConflict,
  ApiDatabaseError,
  ApiExamNotFinal,
  ApiNotFound,
  ApiSessionUnavailable
} from "../errors/http"
import { Authorization } from "../middleware/auth"
import { PublicBankIpRateLimit } from "../middleware/ip-rate-limit"
import { GlobalRateLimit } from "../middleware/rate-limit"

const idParam = HttpApiSchema.param("id", Schema.String)
const codeParam = HttpApiSchema.param("code", Schema.String)
const sessionIdParam = HttpApiSchema.param("sessionId", Schema.String)

export const SessionsGroup = HttpApiGroup.make("sessions").add(
  HttpApiEndpoint.post("createSession")`/exams/${idParam}/sessions`
    .setPayload(CreateSessionInputSchema)
    .addSuccess(ExamSessionSchema, { status: 201 })
    .addError(ApiNotFound, { status: 404 })
    .addError(ApiExamNotFinal, { status: 400 })
    .addError(ApiBadRequest, { status: 400 })
    .addError(ApiDatabaseError, { status: 500 })
    .middleware(Authorization)
    .middleware(GlobalRateLimit)
)
  .add(
    HttpApiEndpoint.get("listExamSessions")`/exams/${idParam}/sessions`
      .addSuccess(TeacherSessionListResponseSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
      .middleware(Authorization)
      .middleware(GlobalRateLimit)
  )
  .add(
    HttpApiEndpoint.get("getSessionMonitor")`/sessions/${sessionIdParam}/monitor`
      .addSuccess(SessionMonitorResponseSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
      .middleware(Authorization)
      .middleware(GlobalRateLimit)
  )
  .add(
    HttpApiEndpoint.post("closeSession")`/sessions/${sessionIdParam}/close`
      .addSuccess(TeacherSessionSummarySchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
      .middleware(Authorization)
      .middleware(GlobalRateLimit)
  )

export const PublicSessionsGroup = HttpApiGroup.make("publicSessions")
  .add(
    HttpApiEndpoint.get("getPublicSession")`/sessions/${codeParam}`
      .addSuccess(SessionDetailResponseSchema)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.post("startSession")`/sessions/${codeParam}/start`
      .setPayload(StartSessionInputSchema)
      .addSuccess(SessionAttemptSchema, { status: 201 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiSessionUnavailable, { status: 403 })
      .addError(ApiBadRequest, { status: 400 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.put("saveSessionAnswers")`/sessions/${codeParam}/answers`
      .setPayload(SaveSessionAnswersInputSchema)
      .addSuccess(SaveSessionAnswersResponseSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiSessionUnavailable, { status: 403 })
      .addError(ApiBadRequest, { status: 400 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.post("submitSession")`/sessions/${codeParam}/submit`
      .setPayload(SubmitSessionInputSchema)
      .addSuccess(SubmitSessionResponseSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiSessionUnavailable, { status: 403 })
      .addError(ApiBadRequest, { status: 400 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .middleware(PublicBankIpRateLimit)
