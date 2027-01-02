import * as HttpApiMiddleware from "@effect/platform/HttpApiMiddleware"
import * as HttpServerRequest from "@effect/platform/HttpServerRequest"
import { Effect, Layer } from "effect"
import { auth } from "../../lib/auth"
import { ApiRateLimited } from "../errors/http"
import {
  AI_GENERATE_RATE_WINDOWS,
  createRateLimitChecker,
  GLOBAL_RATE_WINDOWS,
  persistedRateLimitsEnabled,
  type RateWindow
} from "../lib/rate-limit-core"
import { oncePerRequest } from "../lib/request-session"
import { enforceHit, type TakeHit, takeHitFrom } from "./ip-rate-limit"

export class GlobalRateLimit extends HttpApiMiddleware.Tag<GlobalRateLimit>()("GlobalRateLimit", {
  failure: ApiRateLimited
}) {}

export class AiGenerateRateLimit extends HttpApiMiddleware.Tag<AiGenerateRateLimit>()(
  "AiGenerateRateLimit",
  { failure: ApiRateLimited }
) {}

type TestOpts = { windows: ReadonlyArray<RateWindow>; now?: () => number }

function makeRateLimitMiddleware<T>(take: TakeHit, anonymousUserId?: string): T {
  return Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const session = yield* Effect.tryPromise({
      try: () => oncePerRequest(request, () => auth.api.getSession({ headers: request.headers })),
      catch: () => null
    })
    const userId = session?.user ? session.user.id : anonymousUserId
    if (userId === undefined) return
    yield* enforceHit(take, userId, Date.now())
  }) as unknown as T
}

const testHits = (opts: TestOpts) => takeHitFrom(createRateLimitChecker(opts.windows, opts))
const persistedAiHit = takeHitFrom(AI_GENERATE_RATE_WINDOWS)

export const GlobalRateLimitLive = Layer.succeed(
  GlobalRateLimit,
  makeRateLimitMiddleware(takeHitFrom(createRateLimitChecker(GLOBAL_RATE_WINDOWS)))
)

export const AiGenerateRateLimitLive = Layer.succeed(
  AiGenerateRateLimit,
  makeRateLimitMiddleware(
    persistedRateLimitsEnabled()
      ? (userId, nowMs) => persistedAiHit(`ai:${userId}`, nowMs)
      : takeHitFrom(createRateLimitChecker(AI_GENERATE_RATE_WINDOWS))
  )
)

export function createTestGlobalRateLimitLive(opts: TestOpts) {
  return Layer.succeed(GlobalRateLimit, makeRateLimitMiddleware(testHits(opts)))
}

export function createTestAiGenerateRateLimitLive(opts: TestOpts) {
  return Layer.succeed(AiGenerateRateLimit, makeRateLimitMiddleware(testHits(opts), "test-user"))
}
