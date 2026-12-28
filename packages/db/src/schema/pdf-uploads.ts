import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, timestampMs } from "./columns"
import { pdfUploadStatusEnum } from "./enums"
import { user } from "./users"

export const pdfUploads = sqliteTable(
  "pdf_uploads",
  {
    id: idText(),
    userId: text("user_id").notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull(),
    storageKey: text("storage_key").notNull(),
    status: pdfUploadStatusEnum("status").default("uploaded").notNull(),
    errorMessage: text("error_message"),
    pageCount: integer("page_count"),
    extractedText: text("extracted_text"),
    uploadedAt: createdAtMs("uploaded_at"),
    readyAt: timestampMs("ready_at"),
    deletedAt: timestampMs("deleted_at")
  },
  (t) => [index("pdf_uploads_user_id_idx").on(t.userId)]
)
