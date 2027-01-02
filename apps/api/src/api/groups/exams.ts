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
  ApiDiscussionExists,
  ApiExamNotFinal,
  ApiFinalizeNotAllowed,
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
  )
  .add(
    HttpApiEndpoint.patch("patchExam")`/exams/${idParam}`
      .setUrlParams(ExamPatchUrlParamsSchema)
      .setPayload(Schema.Unknown)
      .addSuccess(Schema.Union(ExamWithQuestionsSchema, ExamSchema))
  )
  .add(
    HttpApiEndpoint.del("deleteExam")`/exams/${idParam}`
      .addSuccess(Schema.Void)
  )
  .add(
    HttpApiEndpoint.post("duplicateExam")`/exams/${idParam}/duplicate`
      .addSuccess(ExamWithQuestionsSchema, { status: 201 })
  )
  .add(
    HttpApiEndpoint.post("shareExam")`/exams/${idParam}/share`
      .addSuccess(ExamShareResponseSchema)
  )
  .add(
    HttpApiEndpoint.post("unshareExam")`/exams/${idParam}/unshare`
      .addSuccess(Schema.Void)
  )
  .add(
    HttpApiEndpoint.post("validateCurriculum")`/exams/${idParam}/validate-curriculum`
      .addSuccess(ExamWithQuestionsSchema)
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.post("finalizeExam")`/exams/${idParam}/finalize`
      .addSuccess(ExamWithQuestionsSchema)
      .addError(ApiFinalizeNotAllowed, { status: 422 })
  )
  .add(
    HttpApiEndpoint.post("discussionExam")`/exams/${idParam}/discussion`
      .setUrlParams(DiscussionUrlParamsSchema)
      .addSuccess(Schema.Unknown)
      .addError(ApiExamNotFinal, { status: 400 })
      .addError(ApiDiscussionExists, { status: 409 })
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.put("saveDiscussion")`/exams/${idParam}/discussion`
      .setPayload(Schema.Unknown)
      .addSuccess(ExamWithQuestionsSchema)
  )
  .add(
    HttpApiEndpoint.get("generateStream")`/exams/${idParam}/generate-stream`
      .addSuccess(GenerateStreamResponseSchema)
  )
  .addError(ApiNotFound, { status: 404 })
  .addError(ApiValidationError422, { status: 422 })
  .middleware(Authorization)
  .middleware(GlobalRateLimit)
