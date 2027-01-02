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
  )
  .add(
    HttpApiEndpoint.post("regenerateQuestion")`/questions/${idParam}/regenerate`
      .setPayload(RegenerateQuestionInputSchema)
      .addSuccess(QuestionSchema)
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.post("undoRegenerateQuestion")`/questions/${idParam}/undo-regenerate`
      .addSuccess(QuestionSchema)
  )
  .add(
    HttpApiEndpoint.post("setQuestionImage")`/questions/${idParam}/image`
      .setPayload(SetSoalImageInputSchema)
      .addSuccess(QuestionSchema)
      .middleware(AiGenerateRateLimit)
  )
  .add(
    HttpApiEndpoint.post("uploadQuestionImage")`/questions/${idParam}/image/upload`
      .setPayload(UploadSoalImageInputSchema)
      .addSuccess(QuestionSchema)
  )
  .add(
    HttpApiEndpoint.del("removeQuestionImage")`/questions/${idParam}/image`
      .addSuccess(QuestionSchema)
  )
  .add(
    HttpApiEndpoint.post("addQuestion")`/exams/${idParam}/questions`
      .setPayload(Schema.Unknown)
      .addSuccess(ExamWithQuestionsSchema, { status: 201 })
  )
  .add(
    HttpApiEndpoint.put("reorderQuestions")`/exams/${idParam}/questions/order`
      .setPayload(Schema.Unknown)
      .addSuccess(ExamWithQuestionsSchema)
  )
  .add(
    HttpApiEndpoint.del("deleteQuestion")`/questions/${idParam}`
      .addSuccess(ExamWithQuestionsSchema)
  )
  .addError(ApiNotFound, { status: 404 })
  .addError(ApiValidationError422, { status: 422 })
  .addError(ApiValidationError422NoDetails, { status: 422 })
  .addError(ApiConflict, { status: 409 })
  .addError(ApiAiError, { status: 502 })
  .middleware(Authorization)
  .middleware(GlobalRateLimit)
