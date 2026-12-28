import { SqlClient } from "@effect/sql/SqlClient"
import type { SqlError } from "@effect/sql/SqlError"
import { Effect } from "effect"
import { ApiDatabaseError } from "../errors/http"
import { bindStatement } from "../services/d1-client"
import { type AppDb, DbClient } from "../services/db"
import { runDb } from "./db-effect"

type Statement<A = unknown> = Effect.Effect<A, SqlError> & {
  toSQL: () => { sql: string; params: Array<unknown> }
}

export function batches<T>(db: AppDb, rows: ReadonlyArray<T>, bindsPerRow: number): Array<Array<T>> {
  const size = Math.floor((db.d1 ? 100 : 32_766) / bindsPerRow)
  const result = []
  for (let i = 0; i < rows.length; i += size) result.push(rows.slice(i, i + size))
  return result
}

function returnedRows(result: unknown): ReadonlyArray<unknown> {
  return typeof result === "object" && result !== null && "results" in result && Array.isArray(result.results)
    ? result.results
    : []
}

/** Commits all writes or none, and returns the rows each write returned, in order. */
export function writeBatch(
  writes: ReadonlyArray<Statement>,
  lease?: Statement<ReadonlyArray<unknown>>
): Effect.Effect<ReadonlyArray<unknown>, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    if (writes.length === 0) return []
    const { d1 } = yield* DbClient
    if (d1) {
      const batch = d1.batch?.bind(d1)
      if (!batch) {
        return yield* Effect.fail(new ApiDatabaseError({ code: "DATABASE_ERROR", error: "D1 batch unavailable" }))
      }
      return yield* Effect.tryPromise({
        try: async () => {
          const statements = writes.map((write) => {
            const { params, sql } = write.toSQL()
            return bindStatement(d1, sql, params)
          })
          if (lease) {
            const { params, sql } = lease.toSQL()
            const assertLease = `SELECT CASE WHEN EXISTS (${sql}) THEN 1 ELSE json('expired job lease') END`
            statements.unshift(bindStatement(d1, assertLease, params))
          }
          const results = await batch(statements)
          return (Array.isArray(results) ? results : []).slice(lease ? 1 : 0).map((result) => returnedRows(result))
        },
        catch: () => new ApiDatabaseError({ code: "DATABASE_ERROR", error: "Failed to commit D1 batch" })
      })
    }
    const client = yield* SqlClient
    return yield* client.withTransaction(Effect.gen(function*() {
      if (lease && (yield* runDb(lease)).length === 0) {
        return yield* Effect.fail(new ApiDatabaseError({ code: "DATABASE_ERROR", error: "Expired job lease" }))
      }
      return yield* Effect.forEach(writes, (write) => runDb(write))
    })).pipe(
      Effect.catchTag(
        "SqlError",
        (error) => Effect.fail(new ApiDatabaseError({ code: "DATABASE_ERROR", error: error.message }))
      )
    )
  })
}
