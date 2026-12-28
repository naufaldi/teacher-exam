import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServer from "@effect/platform/HttpServer"
import { Effect, Layer, ManagedRuntime } from "effect"
import { ParseSpeeds } from "pdf-lib"
import { applyCors, corsPreflightResponse } from "./api/auth-cors"
import { makePdfUploadHandlers, type PdfUploadHandlers } from "./api/bridge/pdf-upload-handlers"
import { adjustGenerateResponseStatus } from "./api/lib/generate-response"
import { sanitizePublicSessionDecodeError } from "./api/lib/public-session-decode-error"
import { setRateLimitD1 } from "./api/lib/rate-limit-core"
import { attachRateLimitHeaders } from "./api/lib/rate-limit-response"
import { setAuthEffectRunner } from "./api/services/auth-service"
import { CurriculumServiceLive } from "./api/services/curriculum-service"
import type { D1Like } from "./api/services/d1-client"
import { D1DbLayer } from "./api/services/d1-db"
import { type AppDb, DbClient } from "./api/services/db"
import { setWorkerBrowserRun } from "./api/services/export-browser-run"
import { R2BindingObjectStorageLive, type R2BucketBinding } from "./api/services/object-storage-r2-binding"
import { withHttpSpan } from "./api/telemetry"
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
    pdfUploads: makePdfUploadHandlers((effect) => managed.runPromise(effect), ParseSpeeds.Fastest),
    handle: async (request) => {
      const url = new URL(request.url)
      const response = await managed.runPromise(
        withHttpSpan(
          request.method,
          url.pathname,
          Effect.promise(() => handler(request))
        )
      )
      const withRateLimit = await attachRateLimitHeaders(response)
      return adjustGenerateResponseStatus(request, await sanitizePublicSessionDecodeError(request, withRateLimit))
    },
    runJobs: async () => {
      const aiService = createDefaultAiService()
      const jobLayer = Layer.mergeAll(
        D1DbLayer(env.DB),
        CurriculumServiceLive,
        R2BindingObjectStorageLive(env.FILES)
      )
      await Effect.runPromise(
        processFileDeletions().pipe(Effect.provide(jobLayer), Effect.ignore)
      )
      await Effect.runPromise(
        processQueuedIngestJobs(3).pipe(Effect.provide(jobLayer), Effect.ignore)
      )
      await Effect.runPromise(
        processQueuedGenerationJobs(aiService, 2).pipe(Effect.provide(jobLayer), Effect.ignore)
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

function routePdfUpload(request: Request, pathname: string, handlers: PdfUploadHandlers): Promise<Response> | null {
  const detail = /^\/api\/pdf-uploads\/([^/]+)$/.exec(pathname)
  if (pathname !== "/api/pdf-uploads" && detail === null) return null
  if (request.method === "OPTIONS") return Promise.resolve(corsPreflightResponse(request))
  if (detail === null) {
    if (request.method === "GET") return handlers.getList(request)
    if (request.method === "POST") return handlers.post(request)
    return null
  }
  const pdfUploadId = detail[1] ?? ""
  if (request.method === "GET") return handlers.getDetail(request, pdfUploadId)
  if (request.method === "DELETE") return handlers.remove(request, pdfUploadId)
  return null
}

export async function handleWorkerRequest(request: Request, env: WorkerBindingsWithDb): Promise<Response> {
  const runtime = await getWorkerRuntime(env)
  const url = new URL(request.url)
  if (url.pathname.startsWith("/api/auth/")) {
    if (request.method === "OPTIONS") return corsPreflightResponse(request)
    return applyCors(request, await withCredentialSignInGuard(getAuth().handler, workerSignInClientKey)(request))
  }
  const pdfUpload = routePdfUpload(request, url.pathname, runtime.pdfUploads)
  if (pdfUpload !== null) {
    return applyCors(request, await pdfUpload)
  }
  return runtime.handle(request)
}

export async function runWorkerJobs(env: WorkerBindingsWithDb): Promise<void> {
  const runtime = await getWorkerRuntime(env)
  await runtime.runJobs()
}
