import * as NodeContext from "@effect/platform-node/NodeContext"
import type { SqlClient } from "@effect/sql/SqlClient"
import { Effect, Layer } from "effect"
import { getSharedDatabaseLayer } from "../api/services/bootstrap-db"
import { type CurriculumService, CurriculumServiceLive } from "../api/services/curriculum-service"
import type { DbClient } from "../api/services/db"
import type { ObjectStorage } from "../api/services/object-storage"
import { ObjectStorageLive } from "../api/services/object-storage-live"
import { processQueuedGenerationJobs } from "../jobs/generation-worker"
import { processQueuedIngestJobs } from "../jobs/ingest-worker"
import { processFileDeletions } from "../lib/pdf-deletion"
import { type AiService, createDefaultAiService } from "../services/AiService"

const WORKER_INTERVAL_MS = 2000
const MAX_GENERATION_TICKS = 4
const MAX_INGEST_TICKS = 1
const MAX_FILE_DELETION_TICKS = 1

type WorkerServices = DbClient | SqlClient | CurriculumService | ObjectStorage

export interface BackgroundWorkerOptions {
  readonly layer?: Layer.Layer<WorkerServices>
  readonly aiService?: AiService
  readonly intervalMs?: number
}

function boundedTick(limit: number, run: () => Promise<unknown>): () => void {
  let active = 0
  return () => {
    if (active >= limit) return
    active += 1
    void run().finally(() => {
      active -= 1
    })
  }
}

export function startBackgroundWorkers(options: BackgroundWorkerOptions = {}): () => void {
  const aiService = options.aiService ?? createDefaultAiService()
  const layer = options.layer ?? Layer.mergeAll(
    getSharedDatabaseLayer(),
    CurriculumServiceLive,
    ObjectStorageLive
  ).pipe(Layer.provide(NodeContext.layer))

  const fileDeletionTick = boundedTick(
    MAX_FILE_DELETION_TICKS,
    () => Effect.runPromise(processFileDeletions().pipe(Effect.provide(layer), Effect.ignore))
  )
  const ingestTick = boundedTick(
    MAX_INGEST_TICKS,
    () => Effect.runPromise(processQueuedIngestJobs(3).pipe(Effect.provide(layer), Effect.ignore))
  )
  const generationTick = boundedTick(
    MAX_GENERATION_TICKS,
    () => Effect.runPromise(processQueuedGenerationJobs(aiService, 2).pipe(Effect.provide(layer), Effect.ignore))
  )
  const tick = () => {
    fileDeletionTick()
    ingestTick()
    generationTick()
  }

  tick()
  const handle = setInterval(tick, options.intervalMs ?? WORKER_INTERVAL_MS)
  return () => clearInterval(handle)
}
