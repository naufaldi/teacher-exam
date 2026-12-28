import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServer from "@effect/platform/HttpServer"
import { Effect, Layer, ManagedRuntime } from "effect"
import { ParseSpeeds } from "pdf-lib"
import { applyCors, corsPreflightResponse } from "./api/auth-cors"
import { makePdfUploadHandlers, type PdfUploadHandlers } from "./api/bridge/pdf-upload-handlers"
import { createCorsLayer } from "./api/cors"
import { TeacherExamApi } from "./api/definition"
import { AccountLive } from "./api/handlers/account"
import { AdminLive } from "./api/handlers/admin"
import { AiLive } from "./api/handlers/ai"
import { AnalyticsLive } from "./api/handlers/analytics"
import { BankLive } from "./api/handlers/bank"
import { BankPublicLive } from "./api/handlers/bank-public"
import { ClassesLive } from "./api/handlers/classes"
import { CurriculumLive } from "./api/handlers/curriculum"
import { DevAuthLive } from "./api/handlers/dev-auth"
import { ExamsLive } from "./api/handlers/exams"
import { ExportsLive, PublicExportsLive } from "./api/handlers/export"
import { HealthLive } from "./api/handlers/health"
import { MeLive } from "./api/handlers/me"
import { PublicExamsLive } from "./api/handlers/public-exams"
import { QuestionsLive } from "./api/handlers/questions"
import { ResultsLive } from "./api/handlers/results"
import { PublicSessionsLive, SessionsLive } from "./api/handlers/sessions"
import { TemplatesLive } from "./api/handlers/templates"
import { adjustGenerateResponseStatus } from "./api/lib/generate-response"
import { sanitizePublicSessionDecodeError } from "./api/lib/public-session-decode-error"
import { setRateLimitD1 } from "./api/lib/rate-limit-core"
import { attachRateLimitHeaders } from "./api/lib/rate-limit-response"
import { AuthorizationLive } from "./api/middleware/auth"
import { PublicBankIpRateLimitLive } from "./api/middleware/ip-rate-limit"
import { AiGenerateRateLimitLive, GlobalRateLimitLive } from "./api/middleware/rate-limit"
import { SuperAdminAuthorizationLive } from "./api/middleware/super-admin"
import { AdminManageServiceLive } from "./api/services/admin-manage-service"
import { AdminServiceLive } from "./api/services/admin-service"
import { AiLayer } from "./api/services/ai"
import { AnalyticsServiceLive } from "./api/services/analytics-service"
import { AppConfigLive } from "./api/services/app-config"
import { AuthServiceLive, setAuthEffectRunner } from "./api/services/auth-service"
import { BankServiceLive } from "./api/services/bank-service"
import { ClassServiceLive } from "./api/services/class-service"
import { CurriculumServiceLive } from "./api/services/curriculum-service"
import type { D1Like } from "./api/services/d1-client"
import { D1DbLayer } from "./api/services/d1-db"
import { type AppDb, DbClient } from "./api/services/db"
import { setWorkerBrowserRun } from "./api/services/export-browser-run"
import { ExportServiceLive } from "./api/services/export-service"
import { GradingServiceLive } from "./api/services/grading-service"
import { R2BindingObjectStorageLive, type R2BucketBinding } from "./api/services/object-storage-r2-binding"
import { SessionServiceLive } from "./api/services/session-service"
import { SoalImageModelLive } from "./api/services/soal-image-model"
import { TemplateServiceLive } from "./api/services/template-service"
import { withHttpSpan } from "./api/telemetry"
import { processQueuedGenerationJobs } from "./jobs/generation-worker"
import { processQueuedIngestJobs } from "./jobs/ingest-worker"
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
  const BankServiceWithDbLive = BankServiceLive.pipe(Layer.provide(dbLayer))
  const TemplateServiceWithDbLive = TemplateServiceLive.pipe(Layer.provide(dbLayer))
  const ClassServiceWithDbLive = ClassServiceLive.pipe(Layer.provide(dbLayer))
  const SessionServiceWithDbLive = SessionServiceLive.pipe(Layer.provide(dbLayer))
  const GradingServiceWithDbLive = GradingServiceLive.pipe(Layer.provide(dbLayer))
  const AnalyticsServiceWithDbLive = AnalyticsServiceLive.pipe(Layer.provide(dbLayer))
  const AdminServiceWithDbLive = AdminServiceLive.pipe(Layer.provide(dbLayer))
  const AdminManageServiceWithDbLive = AdminManageServiceLive.pipe(Layer.provide(dbLayer))

  const CoreLive = Layer.mergeAll(
    AppConfigLive,
    dbLayer,
    AuthServiceLive,
    BankServiceWithDbLive,
    TemplateServiceWithDbLive,
    ClassServiceWithDbLive,
    SessionServiceWithDbLive,
    GradingServiceWithDbLive,
    AnalyticsServiceWithDbLive,
    AdminServiceWithDbLive,
    AdminManageServiceWithDbLive,
    ExportServiceLive
  )

  const MiddlewareLive = Layer.mergeAll(
    AuthorizationLive,
    SuperAdminAuthorizationLive,
    GlobalRateLimitLive,
    AiGenerateRateLimitLive,
    PublicBankIpRateLimitLive
  ).pipe(Layer.provideMerge(CoreLive))

  const SupportingLive = Layer.mergeAll(
    CurriculumServiceLive,
    R2BindingObjectStorageLive(files)
  )

  const HandlersLive = Layer.mergeAll(
    HealthLive,
    DevAuthLive,
    PublicExamsLive,
    PublicExportsLive,
    CurriculumLive,
    MeLive,
    AccountLive,
    ExamsLive,
    ExportsLive,
    QuestionsLive,
    AiLive,
    BankLive,
    BankPublicLive,
    TemplatesLive,
    ClassesLive,
    SessionsLive,
    PublicSessionsLive,
    ResultsLive,
    AnalyticsLive,
    AdminLive
  )

  return HttpApiBuilder.api(TeacherExamApi).pipe(
    Layer.provide(HandlersLive),
    Layer.provide(MiddlewareLive),
    Layer.provide(AiLayer),
    Layer.provide(SoalImageModelLive),
    Layer.provideMerge(createCorsLayer()),
    Layer.provideMerge(SupportingLive),
    Layer.provideMerge(CoreLive),
    Layer.provideMerge(HttpServer.layerContext)
  )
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
