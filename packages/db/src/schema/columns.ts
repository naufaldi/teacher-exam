import { sql } from "drizzle-orm"
import { integer, text } from "drizzle-orm/sqlite-core"

export const sqliteNowMs = sql`(cast(strftime('%s','now') as integer) * 1000)`

export function idText(name = "id") {
  return text(name).primaryKey().$defaultFn(() => crypto.randomUUID())
}

export function timestampMs(name: string) {
  return integer(name, { mode: "timestamp_ms" })
}

export function createdAtMs(name = "created_at") {
  return timestampMs(name).notNull().default(sqliteNowMs)
}

export function updatedAtMs(name = "updated_at") {
  return timestampMs(name).notNull().default(sqliteNowMs)
}

export function boolInt(name: string) {
  return integer(name, { mode: "boolean" })
}

export function jsonText<T>(name: string) {
  return text(name, { mode: "json" }).$type<T>()
}
