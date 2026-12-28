import { index, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, jsonText } from "./columns"
import { user } from "./users"

export const adminAuditLog = sqliteTable(
  "admin_audit_log",
  {
    id: idText(),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    targetLabel: text("target_label").notNull(),
    detail: jsonText<Record<string, unknown>>("detail"),
    createdAt: createdAtMs()
  },
  (t) => [
    index("admin_audit_log_created_at_idx").on(t.createdAt),
    index("admin_audit_log_actor_user_id_idx").on(t.actorUserId)
  ]
)
