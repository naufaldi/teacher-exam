import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { fetchExamGenerateConfig } from "../../lib/exam-generate-config"
import { TeacherExamApi } from "../definition"
import { CurrentUser } from "../middleware/auth"
import { TemplateService } from "../services/template-service"
import { databaseError, notFound } from "./http-errors"

export const TemplatesLive = HttpApiBuilder.group(TeacherExamApi, "templates", (handlers) =>
  handlers
    .handle("listTemplates", () =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* TemplateService
        return yield* service.list(userId)
      }))
    .handle("createTemplate", ({ payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* TemplateService
        return yield* service.create(userId, payload)
      }).pipe(
        Effect.catchTag("TemplateSaveError", (e) => databaseError(`Template save failed: ${String(e.cause)}`))
      ))
    .handle("updateTemplate", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* TemplateService
        return yield* service.update(userId, path.id, payload)
      }).pipe(Effect.catchTag("TemplateNotFoundError", (e) => notFound(`Template ${e.id} not found`))))
    .handle("deleteTemplate", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* TemplateService
        yield* service.remove(userId, path.id)
      }).pipe(Effect.catchTag("TemplateNotFoundError", (e) => notFound(`Template ${e.id} not found`))))
    .handle("applyTemplate", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* TemplateService
        return yield* service.apply(userId, path.id)
      }).pipe(Effect.catchTag("TemplateNotFoundError", (e) => notFound(`Template ${e.id} not found`))))
    .handle("getExamGenerateConfig", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const config = yield* fetchExamGenerateConfig(userId, path.id)
        return config ?? (yield* notFound(`Exam ${path.id} not found`))
      })))
