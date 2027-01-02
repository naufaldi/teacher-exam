import { exams, questions } from "@teacher-exam/db/schema"
import {
  type AnswerKeyCheckMode,
  type ExamWithQuestions,
  ExamWithQuestionsSchema,
  type RegenerateDirection,
  RegenerateDirectionSchema
} from "@teacher-exam/shared"
import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { Cause, Effect, Either, Layer, Match } from "effect"
import { readdirSync, readFileSync } from "node:fs"
import { PDFDocument } from "pdf-lib"
import { runDb } from "../src/api/lib/db-effect"
import { CurriculumServiceLive } from "../src/api/services/curriculum-service"
import type { D1Like } from "../src/api/services/d1-client"
import { D1DbLayer } from "../src/api/services/d1-db"
import { DbClient } from "../src/api/services/db"
import { ObjectStorage } from "../src/api/services/object-storage"
import { MemoryObjectStorageLive } from "../src/api/services/object-storage-memory"
import { enqueueIngestJob, runIngestJob } from "../src/jobs/ingest-worker"
import { executeGenerateExam, type GenerateExamResult } from "../src/lib/ai-generate"
import { resolveExamGrounding } from "../src/lib/exam-grounding"
import { splitGenerationPlan } from "../src/lib/generation-plan"
import { stripCodeFence } from "../src/lib/normalize-ai-output"
import { planReplacement } from "../src/lib/question-replacement"
import { parseAiJsonArray } from "../src/lib/repair-ai-json"
import type { AiService } from "../src/services/AiService"
import { type EvalCase, toGenerateInput } from "./dataset"
import { decode } from "./errors"
import { type EvalQuestion, toEvalQuestions } from "./scorers"

export interface Generated {
  readonly questions: ReadonlyArray<EvalQuestion>
  readonly error?: string
  readonly repairRounds?: number
  readonly answerKeyChecked?: boolean
  readonly replacement?: EvalQuestion
  readonly replacementError?: string
}
export type Generate = (c: EvalCase) => Effect.Effect<Generated>

const USER = "eval-teacher"
const MIGRATIONS = new URL("../../../packages/db/src/migrations/", import.meta.url)

function openMemoryDb(): Database.Database {
  const db = new Database(":memory:")
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"))
  }
  db.prepare("INSERT INTO user (id,name,email,username) VALUES (?,'Eval','eval@example.invalid','eval')").run(USER)
  return db
}

function d1Binding(db: Database.Database): D1Like {
  const prepare = (query: string) => {
    const statement = db.prepare(query)
    const bind = (...params: Array<unknown>) => ({
      run: async () => statement.run(...params),
      all: async () => ({
        results: (statement.reader ? statement.all(...params) : [statement.run(...params)]) as Array<
          Record<string, unknown>
        >
      }),
      raw: async () => {
        if (statement.reader) return statement.raw().all(...params) as Array<Array<unknown>>
        statement.run(...params)
        return []
      },
      execute: () => statement.run(...params)
    })
    return { ...bind(), bind }
  }
  return {
    prepare,
    batch: async (queries) =>
      db.transaction(() => queries.map((q) => (q as unknown as { execute: () => unknown }).execute()))()
  }
}

async function renderPdf(pages: ReadonlyArray<string>): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (const text of pages) {
    doc.addPage([595, 842]).drawText(text, { x: 50, y: 780, size: 12, lineHeight: 16, maxWidth: 495 })
  }
  return Buffer.from(await doc.save())
}

const uploadPdf = (db: Database.Database, pages: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const storage = yield* ObjectStorage
    const id = crypto.randomUUID()
    const key = `documents/${USER}/${id}/original.pdf`
    const bytes = yield* Effect.promise(() => renderPdf(pages))
    yield* storage.putObject(key, bytes, "application/pdf")
    db.prepare("INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key) VALUES (?,?,'eval.pdf',?,?)")
      .run(id, USER, bytes.length, key)
    yield* runIngestJob(id, yield* enqueueIngestJob(id), bytes)
    return id
  })

const failed = (error: string): Effect.Effect<Generated> => Effect.succeed({ questions: [], error })

const toExam = (result: GenerateExamResult): Effect.Effect<ExamWithQuestions | string, unknown> =>
  Match.value(result).pipe(
    Match.tag("success", (r) => decode(ExamWithQuestionsSchema, r.body, "generated exam")),
    Match.tag("accepted", () => Effect.succeed("accepted: generation was queued")),
    Match.tagsExhaustive({
      ai_error: (r) => Effect.succeed(`${r._tag}: ${r.message}`),
      database_error: (r) => Effect.succeed(`${r._tag}: ${r.message}`),
      validation_error: (r) => Effect.succeed(`${r._tag}: ${r.details}`),
      conflict_error: (r) => Effect.succeed(`${r._tag}: ${r.details}`),
      insufficient_materi: (r) => Effect.succeed(`${r._tag}: ${r.details}`)
    })
  )

const replaceFirst = (ai: AiService, exam: ExamWithQuestions, direction: RegenerateDirection) =>
  Effect.gen(function*() {
    const db = yield* DbClient
    const [examRow] = yield* runDb(db.select().from(exams).where(eq(exams.id, exam.id)))
    const rows = yield* runDb(db.select().from(questions).where(eq(questions.examId, exam.id)))
    const original = exam.questions.find((q) => q.generationFailed !== true)
    const row = rows.find((r) => r.id === original?.id)
    if (examRow === undefined || row === undefined || original === undefined) {
      return { replacementError: "no question to replace" }
    }
    const plan = planReplacement({
      exam: examRow,
      row,
      original,
      siblings: exam.questions.filter((q) => q.id !== original.id),
      grounding: yield* resolveExamGrounding(examRow, { focus: original.topic ?? undefined, questionCount: 1 }),
      input: { direction }
    })
    const reply = yield* Effect.either(ai.generate(plan.request))
    if (Either.isLeft(reply)) return { replacementError: String(reply.left.cause) }
    const [generated] = reply.right
    if (generated?._tag !== plan.type) return { replacementError: `expected ${plan.type}` }
    const [replacement] = toEvalQuestions([plan.toQuestion(generated)])
    return replacement === undefined ? { replacementError: "empty replacement" } : { replacement }
  })

export interface GeneratorOptions {
  readonly answerKeyCheck?: AnswerKeyCheckMode
  readonly replace?: boolean
  readonly stage?: (stage: string) => void
}

/** Runs each case through the production generation path on a fresh in-memory SQLite database. */
export const makeGenerator = (ai: AiService, options: GeneratorOptions = {}): Generate => {
  let replaced = 0
  return (c) =>
    Effect.acquireUseRelease(
      Effect.sync(() => openMemoryDb()),
      (db) =>
        Effect.gen(function*() {
          const pdfId = c.pdf === undefined ? undefined : yield* uploadPdf(db, c.pdf.pages)
          let calls = 0
          let answerKeyChecked = false
          const observed: AiService = {
            ...ai,
            generateRaw: (input) => {
              if (input.plainText !== true) {
                calls += 1
                return ai.generateRaw(input)
              }
              options.stage?.("answer-key-check")
              return ai.generateRaw(input).pipe(Effect.tap((raw) =>
                Effect.sync(() => {
                  answerKeyChecked = Either.isRight(Either.try(() => parseAiJsonArray(stripCodeFence(raw), "answers")))
                })
              ))
            }
          }
          const input = {
            ...toGenerateInput(c, pdfId),
            ...(options.answerKeyCheck !== undefined ? { answerKeyCheck: options.answerKeyCheck } : {})
          }
          const exam = yield* toExam(yield* executeGenerateExam(USER, input, observed))
          if (typeof exam === "string") return yield* failed(exam)

          const parts = splitGenerationPlan(
            Array.from({ length: c.totalSoal }, (_, i) => ({
              number: i + 1,
              type: "mcq_single" as const,
              difficulty: "sedang" as const,
              topic: ""
            })),
            { enabled: process.env["AI_PARALLEL_GENERATION"] === "1", pdfAttached: c.pdf?.attachPdf === true }
          ).length
          const directions = RegenerateDirectionSchema.literals
          const direction = directions[replaced % directions.length] ?? "new_context"
          if (options.replace === true) {
            replaced += 1
            options.stage?.("replace")
          }
          return {
            questions: toEvalQuestions(exam.questions),
            repairRounds: Math.max(0, calls - parts),
            ...(answerKeyChecked ? { answerKeyChecked } : {}),
            ...(options.replace === true ? yield* replaceFirst(ai, exam, direction) : {})
          } satisfies Generated
        }).pipe(
          Effect.provide(Layer.mergeAll(D1DbLayer(d1Binding(db)), CurriculumServiceLive, MemoryObjectStorageLive))
        ),
      (db) => Effect.sync(() => db.close())
    ).pipe(Effect.catchAllCause((cause) => failed(Cause.pretty(cause).slice(0, 500))))
}
