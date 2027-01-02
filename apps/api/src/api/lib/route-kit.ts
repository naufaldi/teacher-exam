import type { SqlError } from "@effect/sql/SqlError"
import { Effect } from "effect"
import { ApiDatabaseError, ApiNotFound } from "../errors/http"
import { CurrentUser } from "../middleware/auth"
import { DbClient } from "../services/db"
import { runDb } from "./db-effect"

type Query<A> = Effect.Effect<ReadonlyArray<A>, SqlError, DbClient>

/** The database client and the id of the signed-in user, for use at the top of a handler. */
export const userContext = Effect.all({ db: DbClient, userId: Effect.map(CurrentUser, (user) => user.userId) })

/** Runs a query and returns its first row, or fails with a 404 carrying `error`. */
export function findOne<A>(query: Query<A>, error: string) {
  return Effect.flatMap(
    runDb(query),
    ([row]) => row === undefined ? Effect.fail(new ApiNotFound({ error, code: "NOT_FOUND" })) : Effect.succeed(row)
  )
}

/** Runs a write that must return one row, or fails with a database error carrying `error`. */
export function writeOne<A>(query: Query<A>, error: string) {
  return Effect.flatMap(
    runDb(query),
    ([row]) =>
      row === undefined
        ? Effect.fail(new ApiDatabaseError({ error, code: "DATABASE_ERROR" }))
        : Effect.succeed(row)
  )
}
