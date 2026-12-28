import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import { classes, students } from "./classes"
import { createdAtMs, idText, jsonText, timestampMs, updatedAtMs } from "./columns"
import { examSessionStatusEnum } from "./enums"
import { exams } from "./exams"

export { examSessionStatusEnum }

export const examSessions = sqliteTable(
  "exam_sessions",
  {
    id: idText(),
    examId: text("exam_id")
      .notNull()
      .references(() => exams.id, { onDelete: "cascade" }),
    classId: text("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "cascade" }),
    sessionCode: text("session_code").notNull(),
    opensAt: timestampMs("opens_at").notNull(),
    closesAt: timestampMs("closes_at").notNull(),
    durationMinutes: integer("duration_minutes"),
    status: examSessionStatusEnum("status").notNull().default("scheduled"),
    createdAt: createdAtMs(),
    updatedAt: updatedAtMs()
  },
  (t) => [
    index("exam_sessions_exam_id_idx").on(t.examId),
    uniqueIndex("exam_sessions_session_code_unique").on(t.sessionCode),
    index("exam_sessions_class_id_idx").on(t.classId)
  ]
)

export const sessionStudents = sqliteTable(
  "session_students",
  {
    id: idText(),
    sessionId: text("session_id")
      .notNull()
      .references(() => examSessions.id, { onDelete: "cascade" }),
    studentId: text("student_id").references(() => students.id, { onDelete: "cascade" }),
    studentName: text("student_name").notNull(),
    identifier: text("identifier"),
    token: text("token").notNull(),
    joinedAt: createdAtMs("joined_at"),
    submittedAt: timestampMs("submitted_at"),
    answers: jsonText<unknown>("answers")
  },
  (t) => [
    index("session_students_session_id_idx").on(t.sessionId),
    index("session_students_token_idx").on(t.token),
    index("session_students_student_id_idx").on(t.studentId)
  ]
)
