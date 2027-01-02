import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { boolInt, createdAtMs, idText, jsonText, timestampMs, updatedAtMs } from "./columns"
import { examDifficultyEnum, examStatusEnum, examSubjectEnum, reviewModeEnum, sourceModeEnum } from "./enums"
import { pdfUploads } from "./pdf-uploads"
import { user } from "./users"

export const exams = sqliteTable(
  "exams",
  {
    id: idText(),
    userId: text("user_id").notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    subject: examSubjectEnum("subject"),
    subjectLabel: text("subject_label"),
    grade: integer("grade").notNull(),
    difficulty: examDifficultyEnum("difficulty").notNull(),
    topics: jsonText<Array<string>>("topics").notNull().default([]),
    reviewMode: reviewModeEnum("review_mode").default("fast").notNull(),
    status: examStatusEnum("status").default("draft").notNull(),
    schoolName: text("school_name"),
    academicYear: text("academic_year"),
    examType: text("exam_type").default("TKA").notNull(),
    examDate: text("exam_date"),
    durationMinutes: integer("duration_minutes"),
    instructions: text("instructions"),
    semester: text("semester"),
    classContext: text("class_context"),
    sourceMode: sourceModeEnum("source_mode").default("default").notNull(),
    pdfUploadId: text("pdf_upload_id")
      .references(() => pdfUploads.id, { onDelete: "set null" }),
    freeTopic: text("free_topic"),
    discussionMd: text("discussion_md"),
    discussionStale: boolInt("discussion_stale").default(false).notNull(),
    isPublic: boolInt("is_public").default(false).notNull(),
    publicShareSlug: text("public_share_slug").unique(),
    publishedAt: timestampMs("published_at"),
    bankedAt: timestampMs("banked_at"),
    createdAt: createdAtMs(),
    updatedAt: updatedAtMs()
  },
  (t) => [
    index("exams_user_id_created_at_idx").on(t.userId, t.createdAt),
    index("exams_is_public_banked_at_idx").on(t.isPublic, t.bankedAt),
    index("exams_pdf_upload_id_idx").on(t.pdfUploadId)
  ]
)
