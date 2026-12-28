import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, timestampMs } from "./columns"

/** Stored files waiting to be removed. Has no foreign keys, so rows outlive the upload and the account. */
export const fileDeletions = sqliteTable("file_deletions", {
  storageKey: text("storage_key").primaryKey(),
  attempts: integer("attempts").default(0).notNull(),
  nextAttemptAt: timestampMs("next_attempt_at").notNull(),
  createdAt: createdAtMs()
}, (t) => [index("file_deletions_next_attempt_at_idx").on(t.nextAttemptAt)])
