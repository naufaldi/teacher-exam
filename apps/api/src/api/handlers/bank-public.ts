import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { user } from "@teacher-exam/db"
import { and, or, sql } from "drizzle-orm"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { browseSheets, findSheet, inPublicBank, toPublicBankSheet } from "../lib/bank-kit"

function byAuthor(author: string | undefined) {
  if (!author) return undefined
  const term = `%${author.toLowerCase()}%`
  return or(sql`LOWER(${user.name}) LIKE ${term}`, sql`LOWER(${user.username}) LIKE ${term}`)
}

export const BankPublicLive = HttpApiBuilder.group(TeacherExamApi, "bankPublic", (handlers) =>
  handlers
    .handle("browsePublicBankSheets", ({ urlParams }) =>
      browseSheets(and(inPublicBank, byAuthor(urlParams.author)), urlParams, (row) =>
        toPublicBankSheet(row)))
    .handle("getPublicBankSheet", ({ path }) =>
      Effect.map(findSheet(path.id, inPublicBank), (row) =>
        toPublicBankSheet(row))))
