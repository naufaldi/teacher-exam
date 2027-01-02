import * as HttpApiEndpoint from "@effect/platform/HttpApiEndpoint"
import * as HttpApiGroup from "@effect/platform/HttpApiGroup"
import * as HttpApiSchema from "@effect/platform/HttpApiSchema"
import {
  GradeResultInputSchema,
  GradeSessionResponseSchema,
  SessionResultSchema,
  SessionResultsResponseSchema
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { ApiForbidden, ApiNotFound } from "../errors/http"
import { Authorization } from "../middleware/auth"
import { GlobalRateLimit } from "../middleware/rate-limit"

const sessionIdParam = HttpApiSchema.param("sessionId", Schema.String)
const examIdParam = HttpApiSchema.param("id", Schema.String)
const resultIdParam = HttpApiSchema.param("id", Schema.String)

export const ResultsGroup = HttpApiGroup.make("results")
  .add(
    HttpApiEndpoint.get("listResultsByExam")`/exams/${examIdParam}/results`
      .addSuccess(SessionResultsResponseSchema)
  )
  .add(
    HttpApiEndpoint.post("gradeSession")`/sessions/${sessionIdParam}/grade`
      .addSuccess(GradeSessionResponseSchema)
  )
  .add(
    HttpApiEndpoint.get("listResults")`/sessions/${sessionIdParam}/results`
      .addSuccess(SessionResultsResponseSchema)
  )
  .add(
    HttpApiEndpoint.get("getResult")`/results/${resultIdParam}`
      .addSuccess(SessionResultSchema)
  )
  .add(
    HttpApiEndpoint.post("gradeResult")`/results/${resultIdParam}/grade`
      .setPayload(GradeResultInputSchema)
      .addSuccess(SessionResultSchema)
  )
  .addError(ApiForbidden, { status: 403 })
  .addError(ApiNotFound, { status: 404 })
  .middleware(Authorization)
  .middleware(GlobalRateLimit)
