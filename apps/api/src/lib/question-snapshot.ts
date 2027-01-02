import type { questions } from "@teacher-exam/db"
import { payloadObject } from "./question-mapper"

type QuestionRow = typeof questions.$inferSelect
const KEY = "previousVersion"

/** Removes the stored pre-replacement version from a payload. */
export function withoutSnapshot(payload: unknown): unknown {
  const { [KEY]: snapshot, ...rest } = payloadObject(payload)
  if (snapshot === undefined) return payload
  return Object.keys(rest).length > 0 ? rest : null
}

/** Reads the pre-replacement columns stored in a payload. */
export function readSnapshot(payload: unknown): Record<string, unknown> | undefined {
  const snapshot = payloadObject(payload)[KEY]
  return snapshot !== null && typeof snapshot === "object" ? snapshot as Record<string, unknown> : undefined
}

/** Attaches pre-replacement columns to a payload. */
export function withSnapshot(payload: unknown, snapshot: Record<string, unknown> | undefined): unknown {
  return snapshot === undefined ? payload : { ...payloadObject(payload), [KEY]: snapshot }
}

/** Captures every replaceable column of a question row. */
export function snapshotOf(row: QuestionRow): Record<string, unknown> {
  const { createdAt: _createdAt, examId: _examId, id: _id, number: _number, ...columns } = row
  return { ...columns, payload: withoutSnapshot(row.payload) ?? null }
}
