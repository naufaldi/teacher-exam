import { generationJobs } from "@teacher-exam/db"
import type { GenerateStreamResponse, JobStatus } from "@teacher-exam/shared"
import { and, asc, desc, eq, inArray, isNotNull, lt } from "drizzle-orm"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { DbClient } from "../api/services/db"
import { fetchExamWithQuestions } from "../lib/exams-query"
import { recordQueuedGenerationRequeued, recordQueuedGenerationTimedOut } from "./generation-outcomes"

export const DEFAULT_STALE_RUNNING_JOB_MS = 30 * 60 * 1000

function readReclaimCount(inputJson: Record<string, unknown> | null | undefined): number {
  const value = inputJson?.["reclaimCount"]
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

export function createGenerationJob(
  examId: string,
  questionsTarget: number,
  inputJson: Record<string, unknown>
): Effect.Effect<string, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const existing = yield* runDb(
      db
        .select()
        .from(generationJobs)
        .where(and(eq(generationJobs.examId, examId), inArray(generationJobs.status, ["queued", "running"])))
        .limit(1)
    )
    if (existing[0]) {
      return existing[0].id
    }

    const jobId = crypto.randomUUID()
    yield* runDb(
      db.insert(generationJobs).values({
        id: jobId,
        examId,
        status: "queued",
        questionsTarget,
        questionsDone: 0,
        inputJson
      })
    )
    return jobId
  })
}

export interface GenerationLease {
  readonly jobId: string
  readonly startedAt: Date
}

export function ownsGenerationJob({ jobId, startedAt }: GenerationLease) {
  return and(
    eq(generationJobs.id, jobId),
    eq(generationJobs.status, "running"),
    eq(generationJobs.startedAt, startedAt)
  )
}

export function failGenerationJob(
  lease: GenerationLease,
  error: string,
  questionsDone: number
): Effect.Effect<boolean, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const failed = yield* runDb(
      db.update(generationJobs).set({ status: "failed", error, questionsDone, finishedAt: new Date() })
        .where(ownsGenerationJob(lease))
        .returning({ id: generationJobs.id })
    )
    return failed.length > 0
  })
}

export function getGenerateStreamResponse(
  userId: string,
  examId: string
): Effect.Effect<GenerateStreamResponse | null, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const exam = yield* fetchExamWithQuestions(examId)
    if (!exam || exam.userId !== userId) {
      return null
    }

    const jobRows = yield* runDb(
      db
        .select()
        .from(generationJobs)
        .where(eq(generationJobs.examId, examId))
        .orderBy(desc(generationJobs.createdAt))
        .limit(1)
    )
    const job = jobRows[0]
    const questionsCount = exam.questions.length
    const targetCount = job?.questionsTarget ?? questionsCount
    const status: JobStatus = job?.status ?? (questionsCount > 0 ? "completed" : "failed")
    const done = status === "completed" || status === "failed" || questionsCount >= targetCount

    return {
      status,
      questionsCount,
      targetCount,
      questions: exam.questions,
      done,
      ...(job?.error ? { error: job.error } : {})
    }
  })
}

export function reclaimStaleRunningJobs(
  staleAfterMs: number,
  now: Date = new Date()
): Effect.Effect<number, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const staleBefore = new Date(now.getTime() - staleAfterMs)
    const rows = yield* runDb(
      db
        .select()
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.status, "running"),
            isNotNull(generationJobs.startedAt),
            lt(generationJobs.startedAt, staleBefore)
          )
        )
    )

    let reclaimed = 0
    for (const job of rows) {
      if (!job.startedAt) continue
      const lease = { jobId: job.id, startedAt: job.startedAt }
      const inputJson = (job.inputJson ?? {}) as Record<string, unknown>
      const reclaimCount = readReclaimCount(inputJson)
      if (reclaimCount >= 1) {
        const timedOut = yield* failGenerationJob(lease, "Worker timeout after retry", job.questionsDone)
        if (timedOut) yield* recordQueuedGenerationTimedOut(job.id, job.startedAt)
      } else {
        const requeued = yield* runDb(
          db
            .update(generationJobs)
            .set({
              status: "queued",
              startedAt: null,
              inputJson: { ...inputJson, reclaimCount: reclaimCount + 1 }
            })
            .where(ownsGenerationJob(lease))
            .returning({ id: generationJobs.id })
        )
        if (requeued.length > 0) yield* recordQueuedGenerationRequeued(job.id, job.startedAt)
      }
      reclaimed += 1
    }

    return reclaimed
  })
}

export function listQueuedGenerationJobs(
  limit = 2
): Effect.Effect<ReadonlyArray<{ id: string; examId: string }>, ApiDatabaseError, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const rows = yield* runDb(
      db
        .select({ id: generationJobs.id, examId: generationJobs.examId })
        .from(generationJobs)
        .where(eq(generationJobs.status, "queued"))
        .orderBy(asc(generationJobs.createdAt))
        .limit(limit)
    )
    return rows
  })
}
