import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, jsonText, updatedAtMs } from "./columns"
import { user } from "./users"

export const examTemplates = sqliteTable(
  "exam_templates",
  {
    id: idText(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    config: jsonText<Record<string, unknown>>("config").notNull(),
    usageCount: integer("usage_count").default(0).notNull(),
    createdAt: createdAtMs(),
    updatedAt: updatedAtMs()
  },
  (t) => [index("exam_templates_user_id_idx").on(t.userId)]
)
