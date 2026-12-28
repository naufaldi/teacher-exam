import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createdAtMs, idText, jsonText } from "./columns"
import { answerEnum, questionStatusEnum } from "./enums"
import { exams } from "./exams"

export const questions = sqliteTable("questions", {
  id: idText(),
  examId: text("exam_id").notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  text: text("text").notNull(),
  optionA: text("option_a"),
  optionB: text("option_b"),
  optionC: text("option_c"),
  optionD: text("option_d"),
  correctAnswer: answerEnum("correct_answer"),
  type: text("type").notNull().default("mcq_single"),
  payload: jsonText<unknown>("payload"),
  topic: text("topic"),
  difficulty: text("difficulty"),
  status: questionStatusEnum("status").default("pending").notNull(),
  validationStatus: text("validation_status"),
  validationReason: text("validation_reason"),
  createdAt: createdAtMs()
}, (t) => [index("questions_exam_id_number_idx").on(t.examId, t.number)])
