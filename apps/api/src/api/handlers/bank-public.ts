import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { BankService } from "../services/bank-service"
import { notFound } from "./http-errors"

export const BankPublicLive = HttpApiBuilder.group(
  TeacherExamApi,
  "bankPublic",
  (handlers) =>
    handlers
      .handle("browsePublicBankSheets", ({ urlParams }) =>
        Effect.gen(function*() {
          const bankService = yield* BankService
          return yield* bankService.browsePublicSheets(urlParams)
        }))
      .handle("getPublicBankSheet", ({ path }) =>
        Effect.gen(function*() {
          const bankService = yield* BankService
          return yield* bankService.getPublicSheet(path.id)
        }).pipe(Effect.catchTag("BankNotFoundError", (e) => notFound(`Bank sheet ${e.id} not found`))))
)
