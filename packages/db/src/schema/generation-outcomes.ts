import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, timestampMs } from "./columns"
import { examSubjectEnum, reviewModeEnum, sourceModeEnum } from "./enums"

export const generationModes = ["direct", "queued"] as const
export const generationOutcomeStatuses = ["queued", "running", "success", "partial", "failed"] as const
export const generationFailureStages = [
  "validation",
  "conflict",
  "insufficient_materi",
  "ai",
  "database",
  "curriculum",
  "timeout",
  "unknown"
] as const

export const generationOutcomes = sqliteTable("generation_outcomes", {
  id: text("id").primaryKey(),
  mode: text("mode", { enum: generationModes }).notNull(),
  status: text("status", { enum: generationOutcomeStatuses }).notNull(),
  failureStage: text("failure_stage", { enum: generationFailureStages }),
  sourceMode: sourceModeEnum("source_mode"),
  subject: examSubjectEnum("subject"),
  grade: integer("grade"),
  examType: text("exam_type"),
  reviewMode: reviewModeEnum("review_mode"),
  questionsTarget: integer("questions_target").notNull(),
  questionsCount: integer("questions_count"),
  retryCount: integer("retry_count").default(0).notNull(),
  durationMs: integer("duration_ms"),
  queueWaitMs: integer("queue_wait_ms"),
  startedAt: timestampMs("started_at"),
  finishedAt: timestampMs("finished_at"),
  createdAt: createdAtMs()
}, (t) => [index("generation_outcomes_created_at_idx").on(t.createdAt)])
