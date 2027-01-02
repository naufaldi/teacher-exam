import * as HttpApiEndpoint from "@effect/platform/HttpApiEndpoint"
import * as HttpApiGroup from "@effect/platform/HttpApiGroup"
import { GenerateExamInputSchema, GenerateJobStartedSchema } from "@teacher-exam/shared"
import { Schema } from "effect"
import { ApiAiGenerationError, ApiConflict, ApiValidationError400, ApiValidationError422 } from "../errors/http"
import { Authorization } from "../middleware/auth"
import { AiGenerateRateLimit, GlobalRateLimit } from "../middleware/rate-limit"

export const AiGroup = HttpApiGroup.make("ai")
  .add(
    HttpApiEndpoint.post("generateExam", "/ai/generate")
      .setPayload(GenerateExamInputSchema)
      .addSuccess(Schema.Unknown, { status: 201 })
      .addSuccess(GenerateJobStartedSchema, { status: 202 })
      .middleware(AiGenerateRateLimit)
  )
  .addError(ApiValidationError400, { status: 400 })
  .addError(ApiConflict, { status: 409 })
  .addError(ApiValidationError422, { status: 422 })
  .addError(ApiAiGenerationError, { status: 502 })
  .middleware(Authorization)
  .middleware(GlobalRateLimit)
