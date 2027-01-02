import { examSubjects, generationOutcomes } from "@teacher-exam/db"
import type { GenerateExamInput } from "@teacher-exam/shared"
import { normalizeExamType } from "@teacher-exam/shared"
import { and, eq, lt, sql } from "drizzle-orm"
import { Cause, Effect, Exit, Match, Option } from "effect"
import { runDb } from "../api/lib/db-effect"
import { DbClient } from "../api/services/db"
import type { GenerateExamResult } from "./ai-generate"
import { traceOperation } from "./ai-tracing"
import { EXAM_TYPE_PROFILE } from "./exam-type-profile"
import { pruneQuestionQualityEvents, recordGeneratedQuestions } from "./question-quality"

export const GENERATION_OUTCOME_RETENTION_MS = 90 * 24 * 60 * 60 * 1000

export type GenerationFailureStage = (typeof generationOutcomes.$inferSelect)["failureStage"]

export interface GenerationOutcome {
  readonly status: "queued" | "success" | "partial" | "failed"
  readonly failureStage: GenerationFailureStage
  readonly questionsCount: number | null
}

const failed = (failureStage: NonNullable<GenerationFailureStage>): GenerationOutcome => ({
  status: "failed",
  failureStage,
  questionsCount: null
})

function incompleteCount(body: Record<string, unknown>): number {
  const numbers = body["failedQuestionNumbers"]
  return body["generationIncomplete"] === true && Array.isArray(numbers) ? numbers.length : 0
}

function questionCount(body: Record<string, unknown>): number {
  const list = body["questions"]
  return Array.isArray(list) ? list.length : 0
}

export function classifyGenerationResult(result: GenerateExamResult): GenerationOutcome {
  return Match.value(result).pipe(
    Match.tag("success", ({ body }) => {
      const missing = incompleteCount(body)
      return {
        status: missing > 0 ? "partial" as const : "success" as const,
        failureStage: null,
        questionsCount: questionCount(body) - missing
      }
    }),
    Match.tag("accepted", () => ({ status: "queued" as const, failureStage: null, questionsCount: null })),
    Match.tag("ai_error", () => failed("ai")),
    Match.tag("database_error", () => failed("database")),
    Match.tag("validation_error", () => failed("validation")),
    Match.tag("conflict_error", () => failed("conflict")),
    Match.tag("insufficient_materi", () => failed("insufficient_materi")),
    Match.exhaustive
  )
}

function classifyCause<E>(cause: Cause.Cause<E>): GenerationOutcome {
  const error = Cause.failureOption(cause)
  if (Option.isNone(error)) return failed("unknown")
  const tag = typeof error.value === "object" && error.value !== null && "_tag" in error.value
    ? String(error.value._tag)
    : ""
  if (tag === "AiGenerationError") return failed("ai")
  if (tag === "CurriculumReadError") return failed("curriculum")
  if (tag === "ApiDatabaseError") return failed("database")
  return failed("unknown")
}

export function classifyGenerationExit<E>(exit: Exit.Exit<GenerateExamResult, E>): GenerationOutcome {
  return Exit.match(exit, {
    onFailure: (cause) => classifyCause(cause),
    onSuccess: (result) => classifyGenerationResult(result)
  })
}

function requestFields(input: GenerateExamInput) {
  const examType = normalizeExamType(input.examType ?? "formatif")
  const subject = examSubjects.find((known) => known === input.subject) ?? null
  return {
    sourceMode: input.sourceMode ?? "default",
    subject,
    grade: input.grade,
    examType,
    reviewMode: input.reviewMode,
    questionsTarget: input.totalSoal ?? EXAM_TYPE_PROFILE[examType].defaultTotalSoal
  }
}

/** Traces one generation attempt, links the trace to its outcome row and records the provenance of its questions. */
export function observeGeneration<E, R>(
  outcomeId: string,
  mode: "direct" | "queued",
  input: GenerateExamInput,
  generation: Effect.Effect<GenerateExamResult, E, R>
): Effect.Effect<GenerateExamResult, E, R | DbClient> {
  return traceOperation("exam.generate", generation, {
    attributes: () => {
      const fields = requestFields(input)
      return {
        outcome_id: outcomeId,
        mode,
        subject: fields.subject ?? "custom",
        grade: fields.grade,
        exam_type: fields.examType,
        source_mode: fields.sourceMode,
        review_mode: fields.reviewMode,
        questions_target: fields.questionsTarget,
        answer_key_check: input.answerKeyCheck ?? "off"
      }
    },
    summarize: (exit) => {
      const outcome = classifyGenerationExit(exit)
      return {
        failed: outcome.status === "failed",
        attributes: {
          outcome: outcome.status,
          failure_stage: outcome.failureStage,
          questions_count: outcome.questionsCount
        }
      }
    }
  }).pipe(Effect.onExit((exit) => recordGeneratedQuestions(input, exit)))
}

function bestEffort<A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> {
  return write.pipe(
    Effect.asVoid,
    Effect.catchAllCause(() => Effect.logWarning("generation outcome not recorded"))
  )
}

function finishFields(outcome: GenerationOutcome, startedAt: Date, finishedAt: Date) {
  return {
    status: outcome.status,
    failureStage: outcome.failureStage,
    questionsCount: outcome.questionsCount,
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    finishedAt
  }
}

export function trackDirectGeneration<E, R>(
  input: GenerateExamInput,
  generation: Effect.Effect<GenerateExamResult, E, R>
): Effect.Effect<GenerateExamResult, E, R | DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const id = crypto.randomUUID()
    const startedAt = new Date()
    yield* bestEffort(Effect.suspend(() =>
      runDb(
        db.insert(generationOutcomes).values({
          id,
          mode: "direct",
          status: "running",
          ...requestFields(input),
          startedAt,
          createdAt: startedAt
        })
      )
    ))
    const exit = yield* Effect.exit(observeGeneration(id, "direct", input, generation))
    const finishedAt = new Date()
    yield* bestEffort(Effect.suspend(() =>
      runDb(
        db.update(generationOutcomes)
          .set(finishFields(classifyGenerationExit(exit), startedAt, finishedAt))
          .where(eq(generationOutcomes.id, id))
      )
    ))
    return yield* exit
  })
}

export function trackQueuedGenerationRequest<E, R>(
  input: GenerateExamInput,
  enqueue: Effect.Effect<GenerateExamResult, E, R>
): Effect.Effect<GenerateExamResult, E, R | DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const createdAt = new Date()
    const exit = yield* Effect.exit(enqueue)
    const outcome = classifyGenerationExit(exit)
    const accepted = Exit.isSuccess(exit) && exit.value._tag === "accepted" ? exit.value.body.jobId : undefined
    yield* bestEffort(Effect.suspend(() =>
      runDb(
        db.insert(generationOutcomes).values({
          id: accepted ?? crypto.randomUUID(),
          mode: "queued",
          ...requestFields(input),
          ...(accepted === undefined
            ? finishFields(outcome, createdAt, new Date())
            : { status: "queued" as const }),
          createdAt
        }).onConflictDoNothing()
      )
    ))
    return yield* exit
  })
}

export function recordQueuedGenerationStarted(
  job: { readonly id: string; readonly createdAt: Date },
  input: GenerateExamInput | undefined,
  startedAt: Date
): Effect.Effect<void, never, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const running = {
      status: "running" as const,
      startedAt,
      queueWaitMs: startedAt.getTime() - job.createdAt.getTime()
    }
    const update = yield* runDb(
      db.update(generationOutcomes).set(running).where(eq(generationOutcomes.id, job.id)).returning({
        id: generationOutcomes.id
      })
    )
    if (update.length > 0 || input === undefined) return
    yield* runDb(
      db.insert(generationOutcomes).values({
        id: job.id,
        mode: "queued",
        ...requestFields(input),
        ...running,
        createdAt: job.createdAt
      }).onConflictDoNothing()
    )
  }).pipe((write) => bestEffort(write))
}

export function recordQueuedGenerationFinished<E>(
  jobId: string,
  startedAt: Date,
  exit: Exit.Exit<GenerateExamResult, E>
): Effect.Effect<void, never, DbClient> {
  return recordQueuedOutcome(jobId, startedAt, classifyGenerationExit(exit))
}

export function recordQueuedGenerationTimedOut(jobId: string, startedAt: Date): Effect.Effect<void, never, DbClient> {
  return recordQueuedOutcome(jobId, startedAt, failed("timeout"))
}

function ownsQueuedOutcome(jobId: string, startedAt: Date) {
  return and(
    eq(generationOutcomes.id, jobId),
    eq(generationOutcomes.status, "running"),
    eq(generationOutcomes.startedAt, startedAt)
  )
}

function recordQueuedOutcome(
  jobId: string,
  startedAt: Date,
  outcome: GenerationOutcome
): Effect.Effect<void, never, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    yield* runDb(
      db.update(generationOutcomes)
        .set(finishFields(outcome, startedAt, new Date()))
        .where(ownsQueuedOutcome(jobId, startedAt))
    )
  }).pipe((write) => bestEffort(write))
}

export function recordQueuedGenerationRequeued(
  jobId: string,
  startedAt: Date
): Effect.Effect<void, never, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    yield* runDb(
      db.update(generationOutcomes)
        .set({ status: "queued", startedAt: null, retryCount: sql`${generationOutcomes.retryCount} + 1` })
        .where(ownsQueuedOutcome(jobId, startedAt))
    )
  }).pipe((write) => bestEffort(write))
}

export function pruneGenerationOutcomes(now: Date = new Date()): Effect.Effect<void, never, DbClient> {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const cutoff = new Date(now.getTime() - GENERATION_OUTCOME_RETENTION_MS)
    yield* pruneQuestionQualityEvents(cutoff)
    yield* runDb(db.delete(generationOutcomes).where(lt(generationOutcomes.createdAt, cutoff)))
  }).pipe((write) => bestEffort(write))
}
