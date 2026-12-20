import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import { jsonText, updatedAtMs } from "./columns"

export const rateLimitCounters = sqliteTable("rate_limit_counters", {
  bucketKey: text("bucket_key").primaryKey(),
  hits: jsonText<Record<string, Array<number>>>("hits").notNull(),
  updatedAt: updatedAtMs()
})
