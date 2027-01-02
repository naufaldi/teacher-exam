import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect, Match } from "effect"
import { generateExam } from "../../lib/ai-generate"
import { TeacherExamApi } from "../definition"
import { ApiAiGenerationError, ApiValidationError400, ApiValidationError422 } from "../errors/http"
import { CurrentUser } from "../middleware/auth"
import { AiClient } from "../services/ai"
import { conflict, databaseError } from "./http-errors"

export const AiLive = HttpApiBuilder.group(
  TeacherExamApi,
  "ai",
  (handlers) =>
    handlers.handle("generateExam", ({ payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const aiService = yield* AiClient
        const result = yield* generateExam(userId, payload, aiService).pipe(
          Effect.catchTags({
            AiGenerationError: (err) => Effect.succeed({ _tag: "ai_error" as const, message: String(err.cause) }),
            CurriculumReadError: () =>
              Effect.succeed({ _tag: "database_error" as const, message: "Curriculum lookup failed" })
          })
        )

        return yield* Match.value(result).pipe(
          Match.tag(
            "validation_error",
            ({ details }) => Effect.fail(new ApiValidationError400({ error: "Validation failed", details }))
          ),
          Match.tag("conflict_error", ({ details }) => conflict(details)),
          Match.tag(
            "insufficient_materi",
            ({ details }) =>
              Effect.fail(new ApiValidationError422({ error: "Validation failed", code: "VALIDATION_ERROR", details }))
          ),
          Match.tag(
            "ai_error",
            ({ message }) => Effect.fail(new ApiAiGenerationError({ error: "AI generation failed", message }))
          ),
          Match.tag("database_error", ({ message }) => databaseError(message)),
          Match.tag("accepted", "success", ({ body }) => Effect.succeed(body as never)),
          Match.exhaustive
        )
      }))
)
