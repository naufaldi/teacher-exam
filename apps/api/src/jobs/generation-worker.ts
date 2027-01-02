import type { SqlClient } from "@effect/sql/SqlClient"
import { generationJobs } from "@teacher-exam/db"
import type { GenerateExamInput } from "@teacher-exam/shared"
import { and, eq } from "drizzle-orm"
import { Effect, Exit } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import type { CurriculumService } from "../api/services/curriculum-service"
import { DbClient } from "../api/services/db"
import type { ObjectStorage } from "../api/services/object-storage"
import { executeGenerateExam, type GenerateExamResult } from "../lib/ai-generate"
import {
  DEFAULT_STALE_RUNNING_JOB_MS,
  failGenerationJob,
  type GenerationLease,
  listQueuedGenerationJobs,
  reclaimStaleRunningJobs
} from "../lib/generation-job-service"
import {
  observeGeneration,
  pruneGenerationOutcomes,
  recordQueuedGenerationFinished,
  recordQueuedGenerationStarted
} from "../lib/generation-outcomes"
import type { AiService } from "../services/AiService"

type StoredJobInput = GenerateExamInput & { userId?: string }

export function runGenerationJobById(
  jobId: string,
  examId: string,
  aiService: AiService
): Effect.Effect<
  GenerateExamResult | null,
  ApiDatabaseError,
  DbClient | SqlClient | CurriculumService | ObjectStorage
> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const lease = { jobId, startedAt: new Date() }
    const jobRows = yield* runDb(
      db.update(generationJobs).set({ status: "running", startedAt: lease.startedAt })
        .where(
          and(eq(generationJobs.id, jobId), eq(generationJobs.examId, examId), eq(generationJobs.status, "queued"))
        )
        .returning()
    )
    const job = jobRows[0]
    if (!job) return null
    const stored = job.inputJson as StoredJobInput | null | undefined
    yield* recordQueuedGenerationStarted(job, stored ?? undefined, lease.startedAt)
    return yield* runClaimedGenerationJob(lease, examId, stored, aiService)
  })
}

function runClaimedGenerationJob(
  lease: GenerationLease,
  examId: string,
  stored: StoredJobInput | null | undefined,
  aiService: AiService
): Effect.Effect<
  GenerateExamResult,
  ApiDatabaseError,
  DbClient | SqlClient | CurriculumService | ObjectStorage
> {
  return Effect.gen(function*() {
    if (!stored?.userId) {
      const missing = { _tag: "database_error", message: "Job input missing" } as const
      yield* recordQueuedGenerationFinished(lease.jobId, lease.startedAt, Exit.succeed(missing))
      yield* failGenerationJob(lease, missing.message, 0)
      return missing
    }

    const { userId, ...input } = stored
    const generation = yield* Effect.exit(
      observeGeneration(lease.jobId, "queued", input, executeGenerateExam(userId, input, aiService, { examId, lease }))
    )
    yield* recordQueuedGenerationFinished(lease.jobId, lease.startedAt, generation)
    const result = yield* generation.pipe(
      Effect.catchTag(
        "AiGenerationError",
        (err) => Effect.succeed({ _tag: "ai_error" as const, message: String(err.cause) })
      ),
      Effect.catchTag(
        "CurriculumReadError",
        () => Effect.succeed({ _tag: "database_error" as const, message: "Curriculum lookup failed" })
      )
    )

    if (result._tag === "success") {
      return result
    }

    if (result._tag === "ai_error") {
      yield* failGenerationJob(lease, result.message, 0)
    } else if (
      result._tag === "validation_error" || result._tag === "conflict_error" || result._tag === "insufficient_materi"
    ) {
      yield* failGenerationJob(lease, result.details, 0)
    } else if (result._tag === "database_error") {
      yield* failGenerationJob(lease, result.message, 0)
    }

    return result
  })
}

export function processQueuedGenerationJobs(
  aiService: AiService,
  limit = 2
): Effect.Effect<number, ApiDatabaseError, DbClient | SqlClient | CurriculumService | ObjectStorage> {
  return Effect.gen(function*() {
    yield* pruneGenerationOutcomes()
    yield* reclaimStaleRunningJobs(DEFAULT_STALE_RUNNING_JOB_MS)
    const queued = yield* listQueuedGenerationJobs(limit)
    let processed = 0

    for (const item of queued) {
      const result = yield* runGenerationJobById(item.id, item.examId, aiService).pipe(
        Effect.catchAll(() => Effect.succeed(null))
      )
      if (result) processed += 1
    }
    return processed
  })
}
