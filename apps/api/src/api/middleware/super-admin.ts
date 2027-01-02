import * as HttpApiMiddleware from "@effect/platform/HttpApiMiddleware"
import * as HttpServerRequest from "@effect/platform/HttpServerRequest"
import { user } from "@teacher-exam/db"
import { and, eq, sql } from "drizzle-orm"
import { Context, Effect, Layer, Schema } from "effect"
import { ApiForbidden, ApiUnauthorizedSimple } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { AuthService } from "../services/auth-service"
import { DbClient } from "../services/db"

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

const forbidden = () => new ApiForbidden({ error: "Forbidden", message: "Super admin only" })

/** Admits only a super admin whose sole sign-in method is a password. */
export function requireSuperAdmin(userId: string) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rows = yield* runDb(
      db.select({ id: user.id }).from(user)
        .where(and(
          eq(user.id, userId),
          eq(user.role, "super_admin"),
          sql`exists (select 1 from "account" where "account"."user_id" = "user"."id" and "account"."provider_id" = 'credential')`,
          sql`not exists (select 1 from "account" where "account"."user_id" = "user"."id" and "account"."provider_id" <> 'credential')`
        ))
        .limit(1)
    )
    if (rows.length === 0) return yield* Effect.fail(forbidden())
    return { userId }
  })
}

export const SuperAdminAuthorizationLive = Layer.effect(
  SuperAdminAuthorization,
  Effect.gen(function*() {
    const authService = yield* AuthService
    const db = yield* DbClient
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
      return yield* requireSuperAdmin(session.user.id).pipe(
        Effect.provideService(DbClient, db),
        Effect.mapError(() => forbidden())
      )
    })
  })
)
