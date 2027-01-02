import * as HttpApiEndpoint from "@effect/platform/HttpApiEndpoint"
import * as HttpApiGroup from "@effect/platform/HttpApiGroup"
import * as HttpApiSchema from "@effect/platform/HttpApiSchema"
import {
  ExamWithQuestionsSchema,
  QuestionSchema,
  RegenerateQuestionInputSchema,
  SetSoalImageInputSchema,
  UploadSoalImageInputSchema
} from "@teacher-exam/shared"
import { Schema } from "effect"
import {
  ApiAiError,
  ApiConflict,
  ApiDatabaseError,
  ApiInvalidJsonBodyWithCode,
  ApiNotFound,
  ApiValidationError422,
  ApiValidationError422NoDetails
} from "../errors/http"
import { Authorization } from "../middleware/auth"
import { AiGenerateRateLimit, GlobalRateLimit } from "../middleware/rate-limit"

const idParam = HttpApiSchema.param("id", Schema.String)

export const QuestionsGroup = HttpApiGroup.make("questions")
  .add(
    HttpApiEndpoint.patch("patchQuestion")`/questions/${idParam}`
      .setPayload(Schema.Unknown)
      .addSuccess(QuestionSchema)
      .addError(ApiInvalidJsonBodyWithCode, { status: 400 })
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.post("regenerateQuestion")`/questions/${idParam}/regenerate`
      .setPayload(RegenerateQuestionInputSchema)
      .addSuccess(QuestionSchema)
      .addError(ApiInvalidJsonBodyWithCode, { status: 400 })
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiAiError, { status: 502 })
      .addError(ApiDatabaseError, { status: 500 })
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.post("undoRegenerateQuestion")`/questions/${idParam}/undo-regenerate`
      .addSuccess(QuestionSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.post("setQuestionImage")`/questions/${idParam}/image`
      .setPayload(SetSoalImageInputSchema)
      .addSuccess(QuestionSchema)
      .addError(ApiInvalidJsonBodyWithCode, { status: 400 })
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiAiError, { status: 502 })
      .addError(ApiDatabaseError, { status: 500 })
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.post("uploadQuestionImage")`/questions/${idParam}/image/upload`
      .setPayload(UploadSoalImageInputSchema)
      .addSuccess(QuestionSchema)
      .addError(ApiInvalidJsonBodyWithCode, { status: 400 })
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.del("removeQuestionImage")`/questions/${idParam}/image`
      .addSuccess(QuestionSchema)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.post("addQuestion")`/exams/${idParam}/questions`
      .setPayload(Schema.Unknown)
      .addSuccess(ExamWithQuestionsSchema, { status: 201 })
      .addError(ApiInvalidJsonBodyWithCode, { status: 400 })
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.put("reorderQuestions")`/exams/${idParam}/questions/order`
      .setPayload(Schema.Unknown)
      .addSuccess(ExamWithQuestionsSchema)
      .addError(ApiInvalidJsonBodyWithCode, { status: 400 })
      .addError(ApiValidationError422, { status: 422 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .add(
    HttpApiEndpoint.del("deleteQuestion")`/questions/${idParam}`
      .addSuccess(ExamWithQuestionsSchema)
      .addError(ApiValidationError422NoDetails, { status: 422 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiDatabaseError, { status: 500 })
  )
  .middleware(Authorization)
  .middleware(GlobalRateLimit)
