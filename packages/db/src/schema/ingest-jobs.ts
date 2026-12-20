import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, timestampMs } from "./columns"
import { jobStatusEnum } from "./enums"
import { pdfUploads } from "./pdf-uploads"

export { jobStatusEnum }

export const ingestJobs = sqliteTable("ingest_jobs", {
  id: idText(),
  pdfUploadId: text("pdf_upload_id").notNull()
    .references(() => pdfUploads.id, { onDelete: "cascade" }),
  status: jobStatusEnum("status").default("queued").notNull(),
  error: text("error"),
  startedAt: timestampMs("started_at"),
  finishedAt: timestampMs("finished_at"),
  createdAt: createdAtMs()
})
