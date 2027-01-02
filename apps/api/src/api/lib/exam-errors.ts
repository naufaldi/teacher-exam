import { Effect } from "effect"
import { ApiAiError, ApiValidationError422, ApiValidationError422NoDetails } from "../errors/http"

export const invalidInput = (details: string) =>
  Effect.fail(new ApiValidationError422({ error: "Validation failed", code: "VALIDATION_ERROR", details }))
export const rejected = (error: string) =>
  Effect.fail(new ApiValidationError422NoDetails({ error, code: "VALIDATION_ERROR" }))
export const aiError = (error: string) => Effect.fail(new ApiAiError({ error, code: "AI_ERROR" }))
