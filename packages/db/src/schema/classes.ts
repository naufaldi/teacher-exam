import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, updatedAtMs } from "./columns"
import { examSubjectEnum } from "./enums"
import { user } from "./users"

export const classes = sqliteTable(
  "classes",
  {
    id: idText(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    grade: integer("grade"),
    subject: examSubjectEnum("subject"),
    schoolName: text("school_name"),
    academicYear: text("academic_year"),
    defaultExamType: text("default_exam_type"),
    defaultExamDate: text("default_exam_date"),
    defaultDurationMinutes: integer("default_duration_minutes"),
    defaultInstructions: text("default_instructions"),
    semester: text("semester"),
    createdAt: createdAtMs(),
    updatedAt: updatedAtMs()
  },
  (t) => [index("classes_user_id_idx").on(t.userId)]
)

export const students = sqliteTable(
  "students",
  {
    id: idText(),
    classId: text("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    identifier: text("identifier"),
    createdAt: createdAtMs()
  },
  (t) => [index("students_class_id_idx").on(t.classId)]
)
