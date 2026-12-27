import * as Reactivity from "@effect/experimental/Reactivity"
import * as Client from "@effect/sql/SqlClient"
import { SqlError } from "@effect/sql/SqlError"
import * as Statement from "@effect/sql/Statement"
import { Context, Effect, Layer } from "effect"

export type D1Prepared = {
  bind: (...params: Array<unknown>) => D1Bound
  all: () => Promise<{ results?: Array<Record<string, unknown>> }>
  run: () => Promise<unknown>
  raw: () => Promise<Array<Array<unknown>>>
}

export type D1Bound = {
  all: () => Promise<{ results?: Array<Record<string, unknown>> }>
  run: () => Promise<unknown>
  raw: () => Promise<Array<Array<unknown>>>
}

export type D1Like = {
  prepare: (query: string) => D1Prepared
  batch?: (statements: Array<D1Bound>) => Promise<unknown>
}

function sqlError(cause: unknown, message: string): SqlError {
  return new SqlError({ cause, message })
}

export function bindStatement(db: D1Like, query: string, params: ReadonlyArray<unknown>): D1Bound {
  const prepared = db.prepare(query)
  return params.length === 0 ? prepared : prepared.bind(...params)
}

export function makeD1Client(db: D1Like) {
  return Effect.gen(function*() {
    const compiler = Statement.makeCompilerSqlite()
    const connection = {
      execute(
        sql: string,
        params: ReadonlyArray<unknown>,
        transformRows: (<A extends object>(row: ReadonlyArray<A>) => ReadonlyArray<A>) | undefined
      ) {
        return Effect.tryPromise({
          try: async () => {
            const result = await bindStatement(db, sql, params).all()
            const rows = result.results ?? []
            return transformRows ? transformRows(rows) : rows
          },
          catch: (cause) => sqlError(cause, "Failed to execute D1 statement")
        })
      },
      executeRaw(sql: string, params: ReadonlyArray<unknown>) {
        return Effect.tryPromise({
          try: () => bindStatement(db, sql, params).run(),
          catch: (cause) => sqlError(cause, "Failed to execute D1 statement")
        })
      },
      executeValues(sql: string, params: ReadonlyArray<unknown>) {
        return Effect.tryPromise({
          try: () => bindStatement(db, sql, params).raw(),
          catch: (cause) => sqlError(cause, "Failed to execute D1 statement")
        })
      },
      executeUnprepared(
        sql: string,
        params: ReadonlyArray<unknown>,
        transformRows: (<A extends object>(row: ReadonlyArray<A>) => ReadonlyArray<A>) | undefined
      ) {
        return connection.execute(sql, params, transformRows)
      },
      executeStream() {
        return Effect.dieMessage("executeStream not implemented")
      }
    }

    const client = yield* Client.make({
      acquirer: Effect.succeed(connection),
      compiler,
      spanAttributes: [["db.system.name", "sqlite"]]
    })

    return Object.assign(client, {
      withTransaction: <R, E, A>(self: Effect.Effect<A, E, R>) => self
    })
  })
}

export function D1ClientLive(db: D1Like) {
  return Layer.scopedContext(
    Effect.map(makeD1Client(db), (client) => Context.make(Client.SqlClient, client))
  ).pipe(Layer.provide(Reactivity.layer))
}
