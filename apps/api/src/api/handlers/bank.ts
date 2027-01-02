import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { exams, questions } from "@teacher-exam/db"
import { brandExamId, duplicateExamTitle } from "@teacher-exam/shared"
import { and, eq } from "drizzle-orm"
import { Effect } from "effect"
import { cloneExam, COPIED_EXAM_FIELDS } from "../../lib/exam-clone"
import { examHasActiveSession, fetchQuestionRows, ownedExam } from "../../lib/exams-query"
import { TeacherExamApi } from "../definition"
import { browseSheets, findSheet, inBank, toBankSheet } from "../lib/bank-kit"
import { runDb } from "../lib/db-effect"
import { invalidInput } from "../lib/exam-errors"
import { userContext } from "../lib/route-kit"

const ownSheets = (userId: string) => and(inBank, eq(exams.userId, userId))

export const BankLive = HttpApiBuilder.group(TeacherExamApi, "bank", (handlers) =>
  handlers
    .handle("browseBankSheets", ({ urlParams }) =>
      Effect.gen(function*() {
        const { userId } = yield* userContext
        return yield* browseSheets(ownSheets(userId), urlParams, (row) => toBankSheet(row))
      }))
    .handle("updateBankSheet", ({ path, payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        if (payload.isPublic !== undefined) {
          yield* runDb(
            db.update(exams).set({ isPublic: payload.isPublic, updatedAt: new Date() })
              .where(and(ownedExam(path.id, userId), inBank))
          )
        }
        return toBankSheet(yield* findSheet(path.id, ownSheets(userId)))
      }))
    .handle("useBankSheet", ({ payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const [source] = yield* runDb(
          db.select().from(exams).where(and(eq(exams.id, payload.sourceExamId), inBank)).limit(1)
        )
        if (!source) return yield* invalidInput("Lembar tidak ditemukan di bank")
        const own = source.userId === userId
        if (!own && !source.isPublic) return yield* invalidInput("Lembar tidak tersedia")
        if (!own && (yield* examHasActiveSession(source.id))) {
          return yield* invalidInput("Lembar sedang dipakai untuk ujian aktif")
        }
        const accepted = yield* fetchQuestionRows(source.id, eq(questions.status, "accepted"))
        if (accepted.length === 0) return yield* invalidInput("Lembar tidak memiliki soal")
        const id = yield* cloneExam(source, accepted, {
          ownerId: userId,
          copy: COPIED_EXAM_FIELDS,
          overrides: own
            ? { title: duplicateExamTitle(source) }
            : { schoolName: null, examDate: null, classContext: null },
          questionStatus: "accepted"
        })
        return { examId: brandExamId(id), reviewMode: source.reviewMode }
      }))
    .handle("getBankSheet", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* userContext
        return toBankSheet(yield* findSheet(path.id, ownSheets(userId)))
      })))
