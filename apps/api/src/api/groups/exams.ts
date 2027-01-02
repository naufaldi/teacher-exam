import * as HttpApiEndpoint from "@effect/platform/HttpApiEndpoint"
import * as HttpApiGroup from "@effect/platform/HttpApiGroup"
import * as HttpApiSchema from "@effect/platform/HttpApiSchema"
import {
  DiscussionUrlParamsSchema,
  ExamDetailUrlParamsSchema,
  ExamListItemSchema,
  ExamPatchUrlParamsSchema,
  ExamSchema,
  ExamShareResponseSchema,
  ExamWithQuestionsSchema,
  GenerateStreamResponseSchema
} from "@teacher-exam/shared"
import { Schema } from "effect"
import {
  ApiDatabaseError,
  ApiDiscussionExists,
  ApiExamNotFinal,
  ApiFinalizeNotAllowed,
  ApiInvalidJsonBodyWithCode,
  ApiNotFound,
  ApiValidationError422
} from "../errors/http"
import { Authorization } from "../middleware/auth"
import { AiGenerateRateLimit, GlobalRateLimit } from "../middleware/rate-limit"

const idParam = HttpApiSchema.param("id", Schema.String)

export const ExamsGroup = HttpApiGroup.make("exams")
  .add(
    HttpApiEndpoint.get("listExams", "/exams").addSuccess(Schema.Array(ExamListItemSchema))
  )
  .add(
    HttpApiEndpoint.get("getExam")`/exams/${idParam}`
      .setUrlParams(ExamDetailUrlParamsSchema)
      .addSuccess(ExamWithQuestionsSchema)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.patch("patchExam")`/exams/${idParam}`
      .setUrlParams(ExamPatchUrlParamsSchema)
      .setPayload(Schema.Unknown)
      .addSuccess(Schema.Union(ExamWithQuestionsSchema, ExamSchema))
      .addError(ApiInvalidJsonBodyWithCode, { status: 400 })
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.del("deleteExam")`/exams/${idParam}`
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.post("duplicateExam")`/exams/${idParam}/duplicate`
      .addSuccess(ExamWithQuestionsSchema, { status: 201 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.post("shareExam")`/exams/${idParam}/share`
      .addSuccess(ExamShareResponseSchema)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.post("unshareExam")`/exams/${idParam}/unshare`
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.post("validateCurriculum")`/exams/${idParam}/validate-curriculum`
      .addSuccess(ExamWithQuestionsSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.post("finalizeExam")`/exams/${idParam}/finalize`
      .addSuccess(ExamWithQuestionsSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiFinalizeNotAllowed, { status: 422 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.post("discussionExam")`/exams/${idParam}/discussion`
      .setUrlParams(DiscussionUrlParamsSchema)
      .addSuccess(Schema.Unknown)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiExamNotFinal, { status: 400 })
      .addError(ApiDiscussionExists, { status: 409 })
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.put("saveDiscussion")`/exams/${idParam}/discussion`
      .setPayload(Schema.Unknown)
      .addSuccess(ExamWithQuestionsSchema)
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.get("generateStream")`/exams/${idParam}/generate-stream`
      .addSuccess(GenerateStreamResponseSchema)
      .addError(ApiNotFound, { status: 404 })
  )
  .middleware(Authorization)
  .middleware(GlobalRateLimit)
