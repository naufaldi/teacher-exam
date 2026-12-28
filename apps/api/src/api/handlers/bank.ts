import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { ApiValidationError422 } from "../errors/http"
import { CurrentUser } from "../middleware/auth"
import { BankService } from "../services/bank-service"
import { notFound } from "./http-errors"

export const BankLive = HttpApiBuilder.group(TeacherExamApi, "bank", (handlers) =>
  handlers
    .handle("browseBankSheets", ({ urlParams }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const bankService = yield* BankService
        return yield* bankService.browseSheets(userId, urlParams)
      }))
    .handle("updateBankSheet", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const bankService = yield* BankService
        return yield* bankService.updateSheet(userId, path.id, payload)
      }).pipe(
        Effect.catchTag("BankNotFoundError", (e) => notFound(`Bank sheet ${e.id} not found`))
      ))
    .handle("useBankSheet", ({ payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const bankService = yield* BankService
        return yield* bankService.useSheet(userId, payload)
      }).pipe(
        Effect.catchTag("BankBuildError", (e) =>
          Effect.fail(
            new ApiValidationError422({ error: "Validation failed", code: "VALIDATION_ERROR", details: e.message })
          ))
      ))
    .handle("getBankSheet", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const bankService = yield* BankService
        return yield* bankService.getSheet(userId, path.id)
      }).pipe(Effect.catchTag("BankNotFoundError", (e) => notFound(`Bank sheet ${e.id} not found`)))))
