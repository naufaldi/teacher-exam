import type { SqlError } from "@effect/sql/SqlError"
import { exams, questionQualityEvents, questions } from "@teacher-exam/db"
import type { GenerateExamInput, Question, RegenerateDirection } from "@teacher-exam/shared"
import { lt, sql } from "drizzle-orm"
import { Effect, Exit, Match } from "effect"
import { runDb } from "../api/lib/db-effect"
import { type AppDb, DbClient } from "../api/services/db"
import type { GenerateExamResult } from "./ai-generate"
import { configuredGenerationModel, promptVersion } from "./ai-provenance"
import { rowToQuestion } from "./question-mapper"

type QuestionRow = typeof questions.$inferSelect

const MAX_COMPARED_CHARS = 1000

function bestEffort<A>(
  write: (db: AppDb) => Effect.Effect<A, SqlError, DbClient>
): Effect.Effect<void, never, DbClient> {
  return Effect.gen(function*() {
    yield* runDb(write(yield* DbClient))
  }).pipe(Effect.catchAllCause(() => Effect.logWarning("question quality event not recorded")))
}

/** Records the model and prompt version behind every question a finished generation produced. */
export function recordGeneratedQuestions<E>(
  input: GenerateExamInput,
  exit: Exit.Exit<GenerateExamResult, E>
): Effect.Effect<void, never, DbClient> {
  if (Exit.isFailure(exit) || exit.value._tag !== "success") return Effect.void
  const examId = exit.value.body["id"]
  if (typeof examId !== "string") return Effect.void
  return bestEffort((db) => {
    const pdfAttached = (input.sourceMode ?? "default") !== "default" && input.includePdfImages === true
    const model = configuredGenerationModel(process.env, pdfAttached)
    return db.insert(questionQualityEvents).select(sql`
        select lower(hex(randomblob(16))), ${exams.id}, ${questions.id}, 'generated', ${model}, ${promptVersion()},
          ${exams.subject}, ${exams.grade}, ${exams.examType}, ${exams.sourceMode}, ${exams.reviewMode},
          null, null, 0,
          (select group_concat(code) from (
            select distinct json_extract(value, '$.code') as code
            from json_each(${questions.payload}, '$.qualityFindings')
          )),
          null, ${Date.now()}
        from ${questions} join ${exams} on ${exams.id} = ${questions.examId}
        where ${questions.examId} = ${examId}
          and coalesce(json_extract(${questions.payload}, '$.generationFailed'), 0) = 0
      `)
  })
}

interface Content {
  readonly texts: Record<string, ReadonlyArray<string>>
  readonly key: string
}

const optionTexts = (o: { a: string; b: string; c: string; d: string }) => [o.a, o.b, o.c, o.d]

function content(question: Question): Content {
  return Match.value(question).pipe(
    Match.tag("mcq_single", (q) => ({
      texts: { text: [q.text], options: optionTexts(q.options) },
      key: q.correct
    })),
    Match.tag("mcq_multi", (q) => ({
      texts: { text: [q.text], options: optionTexts(q.options) },
      key: [...q.correct].sort().join(",")
    })),
    Match.tag("true_false", (q) => ({
      texts: { text: [q.text], statements: q.statements.map((s) => s.text) },
      key: q.statements.map((s) => (s.answer ? "1" : "0")).join("")
    })),
    Match.exhaustive
  )
}

function editDistance(a: string, b: string): number {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const x = a.slice(start, endA)
  const y = b.slice(start, endB)
  if (x.length > MAX_COMPARED_CHARS || y.length > MAX_COMPARED_CHARS) return Math.max(x.length, y.length)
  const row = Array.from({ length: y.length + 1 }, (_, j) => j)
  for (let i = 1; i <= x.length; i++) {
    let diagonal = i - 1
    row[0] = i
    for (let j = 1; j <= y.length; j++) {
      const above = row[j] ?? 0
      row[j] = x[i - 1] === y[j - 1] ? diagonal : 1 + Math.min(diagonal, above, row[j - 1] ?? 0)
      diagonal = above
    }
  }
  return row[y.length] ?? 0
}

/** Describes how a question changed: field names, percent of text rewritten and whether the answer key moved. */
export function describeQuestionChange(before: Question, after: Question) {
  const from = content(before)
  const to = content(after)
  const fields: Array<string> = before._tag === after._tag ? [] : ["type"]
  let distance = 0
  let length = 0
  for (const field of new Set([...Object.keys(from.texts), ...Object.keys(to.texts)])) {
    const a = from.texts[field] ?? []
    const b = to.texts[field] ?? []
    let fieldDistance = 0
    let fieldLength = 0
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i] ?? ""
      const y = b[i] ?? ""
      fieldDistance += editDistance(x, y)
      fieldLength += Math.max(x.length, y.length)
    }
    if (fieldDistance === 0 && a.length === b.length) continue
    fields.push(field)
    distance += fieldDistance
    length += fieldLength
  }
  const keyChanged = before._tag !== after._tag || from.key !== to.key
  if (keyChanged) fields.push("correct")
  return { fields, size: length === 0 ? 0 : Math.round((100 * distance) / length), keyChanged }
}

const findingCodes = (question: Question) =>
  [...new Set(question.qualityFindings?.map((f) => f.code))].join(",") || null

/**
 * Records an edit or replacement of a generated question with the check findings it had before.
 * Questions from other sources are skipped.
 */
export function recordQuestionChange(
  kind: "edited" | "replaced",
  before: QuestionRow,
  after: QuestionRow,
  direction?: RegenerateDirection
): Effect.Effect<void, never, DbClient> {
  return bestEffort((db) => {
    const previous = rowToQuestion(before)
    const findings = findingCodes(previous)
    const change = describeQuestionChange(previous, rowToQuestion(after))
    if (kind === "edited" && change.fields.length === 0) return Effect.void
    const e = questionQualityEvents
    return db.insert(questionQualityEvents).select(sql`
        select ${crypto.randomUUID()}, ${e.examId}, ${e.questionId}, ${kind}, ${e.model}, ${e.promptVersion},
          ${e.subject}, ${e.grade}, ${e.examType}, ${e.sourceMode}, ${e.reviewMode},
          ${change.fields.join(",")}, ${change.size}, ${change.keyChanged ? 1 : 0},
          ${findings}, ${direction ?? null}, ${Date.now()}
        from ${e} where ${e.questionId} = ${before.id} and ${e.kind} = 'generated' limit 1
      `)
  })
}

/** Records that a generated question was deleted. Its earlier events stay until the exam is deleted. */
export function recordQuestionDeletion(row: QuestionRow): Effect.Effect<void, never, DbClient> {
  return bestEffort((db) => {
    const e = questionQualityEvents
    return db.insert(questionQualityEvents).select(sql`
        select ${crypto.randomUUID()}, ${e.examId}, ${e.questionId}, 'deleted', ${e.model}, ${e.promptVersion},
          ${e.subject}, ${e.grade}, ${e.examType}, ${e.sourceMode}, ${e.reviewMode},
          null, null, 0, ${findingCodes(rowToQuestion(row))}, null, ${Date.now()}
        from ${e} where ${e.questionId} = ${row.id} and ${e.kind} = 'generated' limit 1
      `)
  })
}

/** Records that the latest replacement of a question was undone. */
export function recordReplacementUndo(questionId: string): Effect.Effect<void, never, DbClient> {
  return bestEffort((db) => {
    const e = questionQualityEvents
    return db.insert(questionQualityEvents).select(sql`
        select ${crypto.randomUUID()}, ${e.examId}, ${e.questionId}, 'undone', ${e.model}, ${e.promptVersion},
          ${e.subject}, ${e.grade}, ${e.examType}, ${e.sourceMode}, ${e.reviewMode},
          ${e.changedFields}, ${e.changeSize}, ${e.keyChanged}, ${e.findings}, ${e.direction}, ${Date.now()}
        from ${e} where ${e.questionId} = ${questionId} and ${e.kind} = 'replaced'
        order by ${e.createdAt} desc, rowid desc limit 1
      `)
  })
}

/** Deletes quality events recorded before the cutoff. */
export function pruneQuestionQualityEvents(cutoff: Date): Effect.Effect<void, never, DbClient> {
  return bestEffort((db) => db.delete(questionQualityEvents).where(lt(questionQualityEvents.createdAt, cutoff)))
}
