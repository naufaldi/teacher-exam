import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, jsonText, timestampMs } from "./columns"
import { exams } from "./exams"
import { jobStatusEnum } from "./ingest-jobs"

export const generationJobs = sqliteTable("generation_jobs", {
  id: idText(),
  examId: text("exam_id").notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  status: jobStatusEnum("status").default("queued").notNull(),
  questionsTarget: integer("questions_target").notNull(),
  questionsDone: integer("questions_done").default(0).notNull(),
  inputJson: jsonText<Record<string, unknown>>("input_json"),
  error: text("error"),
  startedAt: timestampMs("started_at"),
  finishedAt: timestampMs("finished_at"),
  createdAt: createdAtMs()
}, (t) => [
  index("generation_jobs_status_created_at_idx").on(t.status, t.createdAt),
  index("generation_jobs_exam_id_idx").on(t.examId)
])
