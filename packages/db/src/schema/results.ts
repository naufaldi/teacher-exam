import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, jsonText, timestampMs, updatedAtMs } from "./columns"
import { gradedStatusEnum } from "./enums"
import { exams } from "./exams"
import { examSessions, sessionStudents } from "./sessions"

export { gradedStatusEnum }

export const sessionResults = sqliteTable(
  "session_results",
  {
    id: idText(),
    sessionStudentId: text("session_student_id")
      .notNull()
      .references(() => sessionStudents.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => examSessions.id, { onDelete: "cascade" }),
    examId: text("exam_id")
      .notNull()
      .references(() => exams.id, { onDelete: "cascade" }),
    studentName: text("student_name").notNull(),
    score: integer("score").notNull(),
    correctCount: integer("correct_count").notNull(),
    totalCount: integer("total_count").notNull(),
    gradedStatus: gradedStatusEnum("graded_status").notNull().default("auto"),
    answers: jsonText<unknown>("answers"),
    gradedAt: timestampMs("graded_at"),
    createdAt: createdAtMs(),
    updatedAt: updatedAtMs()
  },
  (t) => [
    index("session_results_session_id_idx").on(t.sessionId),
    uniqueIndex("session_results_session_student_id_unique").on(t.sessionStudentId),
    index("session_results_exam_id_idx").on(t.examId)
  ]
)
