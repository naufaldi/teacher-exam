import { exams } from "@teacher-exam/db"
import { UpdateDiscussionInputSchema } from "@teacher-exam/shared"
import { and, eq, sql } from "drizzle-orm"
import { Effect } from "effect"
import { fetchExamWithQuestions } from "../../lib/exams-query"
import { runDb } from "../lib/db-effect"
import { decodeOrFail422 } from "../lib/validate-payload"
import { CurrentUser } from "../middleware/auth"
import { DbClient } from "../services/db"
import { notFound } from "./http-errors"

/** Exam columns to write after its questions change, flagging any existing pembahasan as outdated. */
export function questionsChanged() {
  return {
    updatedAt: new Date(),
    discussionStale: sql<boolean>`${exams.discussionMd} is not null`
  }
}

/** Saves a teacher-edited pembahasan for a sheet they own. */
export const saveDiscussion = (id: string, payload: unknown) =>
  Effect.gen(function*() {
    const { userId } = yield* CurrentUser
    const db = yield* DbClient
    const { discussionMd } = yield* decodeOrFail422(UpdateDiscussionInputSchema, payload)
    const updated = yield* runDb(
      db.update(exams)
        .set({ discussionMd, discussionStale: false, updatedAt: new Date() })
        .where(and(eq(exams.id, id), eq(exams.userId, userId)))
        .returning({ id: exams.id })
    )
    const exam = updated.length > 0 ? yield* fetchExamWithQuestions(id) : null
    return exam ?? (yield* notFound("Exam not found"))
  })
