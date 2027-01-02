import { examSessions, sessionStudents } from "@teacher-exam/db"
import type { AdminEditLock } from "@teacher-exam/shared"
import { eq, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { DbClient } from "../api/services/db"
import { examHasActiveSession } from "./exams-query"

export interface ExamEditLocks {
  readonly examLock: AdminEditLock
  readonly questionLock: AdminEditLock
}

export function examEditLocks(examId: string): Effect.Effect<ExamEditLocks, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    if (yield* examHasActiveSession(examId)) {
      return { examLock: "active_session", questionLock: "active_session" }
    }
    const db = yield* DbClient
    const attempts = yield* runDb(
      db.select({ id: sessionStudents.id })
        .from(sessionStudents)
        .innerJoin(examSessions, eq(sessionStudents.sessionId, examSessions.id))
        .where(eq(examSessions.examId, examId))
        .limit(1)
    )
    return { examLock: "none", questionLock: attempts.length > 0 ? "attempts" : "none" }
  })
}

/** SQL form of `examHasActiveSession`, for guarding a write to `exams` inside a batch. */
export const noActiveSession = () =>
  sql`not exists (select 1 from "exam_sessions" where "exam_sessions"."exam_id" = "exams"."id" and "exam_sessions"."status" != 'closed' and "exam_sessions"."closes_at" > ${Date.now()})`

/** Guards a write to `exams` so that it applies only while no student attempted the exam. */
export const noExamAttempts = () =>
  sql`not exists (select 1 from "session_students" inner join "exam_sessions" on "exam_sessions"."id" = "session_students"."session_id" where "exam_sessions"."exam_id" = "exams"."id")`
