import * as SqliteDrizzle from "@effect/sql-drizzle/Sqlite"
import * as schema from "@teacher-exam/db/schema"
import { Effect, Layer } from "effect"
import { D1ClientLive, type D1Like } from "./d1-client"
import { type AppDb, DbClient } from "./db"

export function D1DbLayer(db: D1Like) {
  const drizzleLayer = Layer.effect(
    DbClient,
    Effect.map(
      SqliteDrizzle.makeWithConfig(
        { schema: schema as Record<string, unknown> } as Parameters<typeof SqliteDrizzle.makeWithConfig>[0]
      ),
      (sqlite) => Object.assign(sqlite, { d1: db }) as unknown as AppDb
    )
  )
  return drizzleLayer.pipe(
    Layer.provideMerge(D1ClientLive(db)),
    Layer.orDie
  )
}
