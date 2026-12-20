import * as SqliteDrizzle from "@effect/sql-drizzle/Sqlite"
import * as schema from "@teacher-exam/db/schema"
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy"
import { Context, Effect, Layer } from "effect"
import { AppConfigLive } from "./app-config"
import { SqliteClientLive } from "./sqlite-client"

export type AppDb = SqliteRemoteDatabase<typeof schema>

export class DbClient extends Context.Tag("DbClient")<DbClient, AppDb>() {}

const SqliteDrizzleLayer = Layer.effect(
  DbClient,
  Effect.map(
    SqliteDrizzle.makeWithConfig(
      { schema: schema as Record<string, unknown> } as Parameters<typeof SqliteDrizzle.makeWithConfig>[0]
    ),
    (db) => db as unknown as AppDb
  )
)

export const DbLayer = SqliteDrizzleLayer.pipe(
  Layer.provideMerge(SqliteClientLive),
  Layer.provide(AppConfigLive),
  Layer.orDie
)
