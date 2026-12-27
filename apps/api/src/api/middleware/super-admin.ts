import * as HttpApiMiddleware from "@effect/platform/HttpApiMiddleware"
import * as HttpServerRequest from "@effect/platform/HttpServerRequest"
import { Context, Effect, Layer, Schema } from "effect"
import { ApiForbidden, ApiUnauthorizedSimple } from "../errors/http"
import { AdminService } from "../services/admin-service"
import { AuthService } from "../services/auth-service"

export class CurrentSuperAdmin extends Context.Tag("CurrentSuperAdmin")<
  CurrentSuperAdmin,
  { readonly userId: string }
>() {}

export class SuperAdminAuthorization extends HttpApiMiddleware.Tag<SuperAdminAuthorization>()(
  "SuperAdminAuthorization",
  {
    failure: Schema.Union(ApiUnauthorizedSimple, ApiForbidden),
    provides: CurrentSuperAdmin
  }
) {}

export const SuperAdminAuthorizationLive = Layer.effect(
  SuperAdminAuthorization,
  Effect.gen(function*() {
    const authService = yield* AuthService
    const admin = yield* AdminService
    return Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      const headers = new Headers()
      for (const [key, value] of Object.entries(request.headers)) {
        if (value !== undefined) headers.set(key, value)
      }
      const session = yield* authService.getSession(headers, { fresh: true }).pipe(
        Effect.mapError(() => new ApiUnauthorizedSimple({ error: "Unauthorized" }))
      )
      if (!session?.user) {
        return yield* Effect.fail(new ApiUnauthorizedSimple({ error: "Unauthorized" }))
      }
      return yield* admin.requireSuperAdmin(session.user.id).pipe(
        Effect.mapError(() => new ApiForbidden({ error: "Forbidden", message: "Super admin only" }))
      )
    })
  })
)
