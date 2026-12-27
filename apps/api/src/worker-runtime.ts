import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServer from "@effect/platform/HttpServer"
import { Effect, Layer, ManagedRuntime } from "effect"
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
import { AuthServiceLive } from "./api/services/auth-service"
import { BankServiceLive } from "./api/services/bank-service"
import { ClassServiceLive } from "./api/services/class-service"
import { CurriculumServiceLive } from "./api/services/curriculum-service"
import type { D1Like } from "./api/services/d1-client"
import { D1DbLayer } from "./api/services/d1-db"
import { type AppDb, DbClient } from "./api/services/db"
import { setWorkerBrowserRun } from "./api/services/export-browser-run"
import { ExportServiceLive } from "./api/services/export-service"
import { GradingServiceLive } from "./api/services/grading-service"
import { MemoryObjectStorageLive } from "./api/services/object-storage-memory"
import { SessionServiceLive } from "./api/services/session-service"
import { SoalImageModelLive } from "./api/services/soal-image-model"
import { TemplateServiceLive } from "./api/services/template-service"
import { withHttpSpan } from "./api/telemetry"
import { processQueuedGenerationJobs } from "./jobs/generation-worker"
import { processQueuedIngestJobs } from "./jobs/ingest-worker"
import { initAuth } from "./lib/auth"
import { createDefaultAiService } from "./services/AiService"
import { applyWorkerEnv, type WorkerBindings } from "./worker-env"

type WorkerRuntime = {
  readonly db: AppDb
  readonly handle: (request: Request) => Promise<Response>
  readonly runJobs: () => Promise<void>
}

let runtimePromise: Promise<WorkerRuntime> | undefined

function workerLayer(db: D1Like) {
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
    MemoryObjectStorageLive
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

async function bootWorker(env: WorkerBindings): Promise<WorkerRuntime> {
  applyWorkerEnv(env)
  setRateLimitD1(env.DB)
  if (env.BROWSER !== undefined) {
    setWorkerBrowserRun(env.BROWSER)
  }

  const layer = workerLayer(env.DB)
  const managed = ManagedRuntime.make(layer)
  const db = await managed.runPromise(DbClient)
  initAuth(db)
  const { handler } = HttpApiBuilder.toWebHandler(layer)

  return {
    db,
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
        MemoryObjectStorageLive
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

export function getWorkerRuntime(env: WorkerBindings): Promise<WorkerRuntime> {
  if (runtimePromise === undefined) {
    runtimePromise = bootWorker(env)
  }
  return runtimePromise
}

export async function handleWorkerRequest(request: Request, env: WorkerBindings): Promise<Response> {
  const runtime = await getWorkerRuntime(env)
  const url = new URL(request.url)
  if (url.pathname.startsWith("/api/auth/")) {
    const { getAuth } = await import("./lib/auth.js")
    return getAuth().handler(request)
  }
  return runtime.handle(request)
}

export async function runWorkerJobs(env: WorkerBindings): Promise<void> {
  const runtime = await getWorkerRuntime(env)
  await runtime.runJobs()
}
