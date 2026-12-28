import { Effect } from "effect"
import { ApiBadRequest, ApiConflict, ApiDatabaseError, ApiForbidden, ApiNotFound } from "../errors/http"

export const notFound = (error: string) => Effect.fail(new ApiNotFound({ error, code: "NOT_FOUND" }))
export const forbidden = (message: string) => Effect.fail(new ApiForbidden({ error: "Forbidden", message }))
export const databaseError = (error: string) => Effect.fail(new ApiDatabaseError({ error, code: "DATABASE_ERROR" }))
export const badRequest = (error: string) => Effect.fail(new ApiBadRequest({ error, code: "BAD_REQUEST" }))
export const conflict = (error: string) => Effect.fail(new ApiConflict({ error }))
