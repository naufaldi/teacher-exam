import { Effect } from "effect"
import {
  ApiAiError,
  ApiBadRequest,
  ApiConflict,
  ApiDatabaseError,
  ApiForbidden,
  ApiNotFound,
  ApiValidationError422,
  ApiValidationError422NoDetails
} from "../errors/http"

export const notFound = (error: string) => Effect.fail(new ApiNotFound({ error, code: "NOT_FOUND" }))
export const forbidden = (message: string) => Effect.fail(new ApiForbidden({ error: "Forbidden", message }))
export const databaseError = (error: string) => Effect.fail(new ApiDatabaseError({ error, code: "DATABASE_ERROR" }))
export const badRequest = (error: string) => Effect.fail(new ApiBadRequest({ error, code: "BAD_REQUEST" }))
export const conflict = (error: string) => Effect.fail(new ApiConflict({ error }))
export const invalidInput = (details: string) =>
  Effect.fail(new ApiValidationError422({ error: "Validation failed", code: "VALIDATION_ERROR", details }))
export const rejected = (error: string) =>
  Effect.fail(new ApiValidationError422NoDetails({ error, code: "VALIDATION_ERROR" }))
export const aiError = (error: string) => Effect.fail(new ApiAiError({ error, code: "AI_ERROR" }))
