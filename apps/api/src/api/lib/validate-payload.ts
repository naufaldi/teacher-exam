import { Effect, Schema } from "effect"
import { ApiValidationError422 } from "../errors/http"

export function decodeOrFail422<A, I>(
  schema: Schema.Schema<A, I>,
  payload: unknown
): Effect.Effect<A, ApiValidationError422> {
  return Effect.gen(function*() {
    const parsed = Schema.decodeUnknownEither(schema)(payload)
    if (parsed._tag === "Left") {
      return yield* Effect.fail(
        new ApiValidationError422({
          error: "Validation failed",
          code: "VALIDATION_ERROR",
          details: String(parsed.left)
        })
      )
    }
    return parsed.right
  })
}
