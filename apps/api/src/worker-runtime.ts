import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServer from "@effect/platform/HttpServer"
import { Effect, Layer, ManagedRuntime } from "effect"
import { ParseSpeeds } from "pdf-lib"
import { makePdfUploadHandlers, type PdfUploadHandlers } from "./api/bridge/pdf-upload-handlers"
import { routeApiRequest } from "./api/bridge/route-request"
import { tracedApiHandler } from "./api/lib/generate-response"
import { setRateLimitD1 } from "./api/lib/rate-limit-core"
import { setAuthEffectRunner } from "./api/services/auth-service"
import { CurriculumServiceLive } from "./api/services/curriculum-service"
import type { D1Like } from "./api/services/d1-client"
import { D1DbLayer } from "./api/services/d1-db"
import { type AppDb, DbClient } from "./api/services/db"
import { setWorkerBrowserRun } from "./api/services/export-browser-run"
import { R2BindingObjectStorageLive, type R2BucketBinding } from "./api/services/object-storage-r2-binding"
import { processQueuedGenerationJobs } from "./jobs/generation-worker"
import { processQueuedIngestJobs } from "./jobs/ingest-worker"
import { makeApiLayer, makeCoreLive } from "./layers/api-composition"
import { getAuth, initAuth } from "./lib/auth"
import { withCredentialSignInGuard, workerSignInClientKey } from "./lib/credential-sign-in-guard"
import { assertDevAuthNotEnabledInProduction } from "./lib/dev-auth"
import { processFileDeletions } from "./lib/pdf-deletion"
import { createDefaultAiService } from "./services/AiService"
import { applyWorkerEnv, type WorkerBindingsWithDb } from "./worker-env"

type WorkerRuntime = {
  readonly db: AppDb
  readonly handle: (request: Request) => Promise<Response>
  readonly pdfUploads: PdfUploadHandlers
  readonly runJobs: () => Promise<void>
}

let runtimePromise: Promise<WorkerRuntime> | undefined

function workerLayer(db: D1Like, files: R2BucketBinding | undefined) {
  const dbLayer = D1DbLayer(db)
  const coreLive = makeCoreLive(dbLayer)
  const supportingLive = Layer.mergeAll(
    CurriculumServiceLive,
    R2BindingObjectStorageLive(files)
  )
  return makeApiLayer(coreLive, supportingLive).pipe(Layer.provideMerge(HttpServer.layerContext))
}

async function bootWorker(env: WorkerBindingsWithDb): Promise<WorkerRuntime> {
  applyWorkerEnv(env)
  assertDevAuthNotEnabledInProduction()
  setRateLimitD1(env.DB)
  if (env.BROWSER !== undefined) {
    setWorkerBrowserRun(env.BROWSER)
  }

  const dbRuntime = ManagedRuntime.make(D1DbLayer(env.DB))
  const db = await dbRuntime.runPromise(DbClient)
  setAuthEffectRunner((effect) => dbRuntime.runPromise(effect))
  initAuth(db)

  const layer = workerLayer(env.DB, env.FILES)
  const managed = ManagedRuntime.make(layer)
  const { handler } = HttpApiBuilder.toWebHandler(layer)

  return {
    db,
    pdfUploads: makePdfUploadHandlers((effect) => managed.runPromise(effect), ParseSpeeds.Fastest, true),
    handle: tracedApiHandler(handler, (effect) => managed.runPromise(effect)),
    runJobs: async () => {
      const aiService = createDefaultAiService()
      const jobLayer = Layer.mergeAll(
        D1DbLayer(env.DB),
        CurriculumServiceLive,
        R2BindingObjectStorageLive(env.FILES)
      )
      await Effect.runPromise(
        Effect.gen(function*() {
          yield* Effect.ignore(processFileDeletions())
          yield* Effect.ignore(processQueuedIngestJobs(3))
          yield* Effect.ignore(processQueuedGenerationJobs(aiService, 2))
        }).pipe(Effect.provide(jobLayer))
      )
    }
  }
}

export function getWorkerRuntime(env: WorkerBindingsWithDb): Promise<WorkerRuntime> {
  if (runtimePromise === undefined) {
    const booting = bootWorker(env)
    runtimePromise = booting
    booting.catch(() => {
      if (runtimePromise === booting) {
        runtimePromise = undefined
      }
    })
  }
  return runtimePromise
}

export async function handleWorkerRequest(request: Request, env: WorkerBindingsWithDb): Promise<Response> {
  const runtime = await getWorkerRuntime(env)
  return routeApiRequest(request, {
    auth: (authRequest) => withCredentialSignInGuard(getAuth().handler, workerSignInClientKey)(authRequest),
    pdfUploads: runtime.pdfUploads,
    api: runtime.handle
  })
}

export async function runWorkerJobs(env: WorkerBindingsWithDb): Promise<void> {
  const runtime = await getWorkerRuntime(env)
  await runtime.runJobs()
}
