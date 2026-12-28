import { index, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, jsonText } from "./columns"
import { chunkSourceEnum } from "./enums"

export { chunkSourceEnum }

export const documentChunks = sqliteTable("document_chunks", {
  id: idText(),
  docId: text("doc_id").notNull(),
  source: chunkSourceEnum("source").notNull(),
  content: text("content").notNull(),
  metadata: jsonText<Record<string, unknown>>("metadata").default({}).notNull(),
  embedding: jsonText<Array<number>>("embedding"),
  createdAt: createdAtMs()
}, (t) => [index("document_chunks_doc_id_source_idx").on(t.docId, t.source)])
