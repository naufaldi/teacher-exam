import { exams } from "@teacher-exam/db"
import { UpdateDiscussionInputSchema } from "@teacher-exam/shared"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import { fetchExamWithQuestions, ownedExam } from "../../lib/exams-query"
import { findOne, userContext } from "../lib/route-kit"
import { decodeOrFail422 } from "../lib/validate-payload"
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
    const { db, userId } = yield* userContext
    const { discussionMd } = yield* decodeOrFail422(UpdateDiscussionInputSchema, payload)
    yield* findOne(
      db.update(exams)
        .set({ discussionMd, discussionStale: false, updatedAt: new Date() })
        .where(ownedExam(id, userId))
        .returning({ id: exams.id }),
      "Exam not found"
    )
    return (yield* fetchExamWithQuestions(id)) ?? (yield* notFound("Exam not found"))
  })
