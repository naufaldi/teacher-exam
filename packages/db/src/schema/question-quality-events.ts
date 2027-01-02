import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { boolInt, createdAtMs, idText } from "./columns"
import { examSubjectEnum, reviewModeEnum, sourceModeEnum } from "./enums"
import { exams } from "./exams"

export const questionQualityKinds = ["generated", "edited", "replaced", "undone", "deleted"] as const

/** Content-free record of how teachers treat each generated question. */
export const questionQualityEvents = sqliteTable("question_quality_events", {
  id: idText(),
  examId: text("exam_id").notNull().references(() => exams.id, { onDelete: "cascade" }),
  questionId: text("question_id").notNull(),
  kind: text("kind", { enum: questionQualityKinds }).notNull(),
  model: text("model").notNull(),
  promptVersion: text("prompt_version").notNull(),
  subject: examSubjectEnum("subject"),
  grade: integer("grade").notNull(),
  examType: text("exam_type").notNull(),
  sourceMode: sourceModeEnum("source_mode").notNull(),
  reviewMode: reviewModeEnum("review_mode").notNull(),
  changedFields: text("changed_fields"),
  changeSize: integer("change_size"),
  keyChanged: boolInt("key_changed").default(false).notNull(),
  findings: text("findings"),
  direction: text("direction"),
  createdAt: createdAtMs()
}, (t) => [
  index("question_quality_events_exam_id_idx").on(t.examId),
  index("question_quality_events_question_id_idx").on(t.questionId),
  index("question_quality_events_created_at_idx").on(t.createdAt)
])
