import { SqliteClient } from "@effect/sql-sqlite-node"
import { resolveSqliteFilename } from "@teacher-exam/db/sqlite-path"
import { Effect, Layer } from "effect"
import { AppConfig } from "./app-config"

export const SqliteClientLive = Layer.unwrapEffect(
  Effect.gen(function*() {
    const config = yield* AppConfig
    return SqliteClient.layer({
      filename: resolveSqliteFilename(config.databaseUrl)
    })
  })
)
