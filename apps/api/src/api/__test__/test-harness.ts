import { NodeContext } from "@effect/platform-node"
import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServer from "@effect/platform/HttpServer"
import type { SqlClient } from "@effect/sql/SqlClient"
import { db } from "@teacher-exam/db"
import { Effect, Layer, Stream } from "effect"
import { initAuth } from "../../lib/auth"
import { createCorsLayer } from "../cors"
import { TeacherExamApi } from "../definition"
import { AccountLive } from "../handlers/account"
import { AdminLive } from "../handlers/admin"
import { AiLive } from "../handlers/ai"
import { AnalyticsLive } from "../handlers/analytics"
import { BankLive } from "../handlers/bank"
import { BankPublicLive } from "../handlers/bank-public"
import { ClassesLive } from "../handlers/classes"
import { CurriculumLive } from "../handlers/curriculum"
import { DevAuthLive } from "../handlers/dev-auth"
import { ExamsLive } from "../handlers/exams"
import { ExportsLive, PublicExportsLive } from "../handlers/export"
import { HealthLive } from "../handlers/health"
import { MeLive } from "../handlers/me"
import { PublicExamsLive } from "../handlers/public-exams"
import { QuestionsLive } from "../handlers/questions"
import { ResultsLive } from "../handlers/results"
import { PublicSessionsLive, SessionsLive } from "../handlers/sessions"
import { TemplatesLive } from "../handlers/templates"
import { adjustGenerateResponseStatus } from "../lib/generate-response"
import { sanitizePublicSessionDecodeError } from "../lib/public-session-decode-error"
import { attachRateLimitHeaders } from "../lib/rate-limit-response"
import { AuthorizationLive, TestAuthorizationLive } from "../middleware/auth"
import {
  createTestPublicBankIpRateLimitLive,
  PublicBankIpRateLimitLive,
  type PublicBankRateLimitTestOpts
} from "../middleware/ip-rate-limit"
import {
  AiGenerateRateLimitLive,
  createTestAiGenerateRateLimitLive,
  createTestGlobalRateLimitLive,
  GlobalRateLimitLive
} from "../middleware/rate-limit"
import { SuperAdminAuthorizationLive } from "../middleware/super-admin"
import { type AdminManageService, AdminManageServiceLive } from "../services/admin-manage-service"
import { type AdminService, AdminServiceLive } from "../services/admin-service"
import { type AiClient, TestAiLayer } from "../services/ai"
import { type AnalyticsService, AnalyticsServiceLive } from "../services/analytics-service"
import type { AuthService } from "../services/auth-service"
import { AuthServiceLive } from "../services/auth-service"
import { type BankService, BankServiceLive } from "../services/bank-service"
import { type ClassService, ClassServiceLive } from "../services/class-service"
import { type CurriculumService, TestCurriculumLayer } from "../services/curriculum-service"
import type { DbClient } from "../services/db"
import type { ExportService } from "../services/export-service"
import { ExportServiceLive } from "../services/export-service"
import { type GradingService, GradingServiceLive } from "../services/grading-service"
import { FilesystemObjectStorageLive } from "../services/object-storage-filesystem"
import { type SessionService, SessionServiceLive } from "../services/session-service"
import { TestSoalImageModelLive } from "../services/soal-image-model"
import { type TemplateService, TemplateServiceLive } from "../services/template-service"
import { createTestDbLayer, TestSqlLayer } from "../services/test-db"

import type { AiService } from "../../services/AiService"

initAuth(db as never)

const defaultTestAiService: AiService = {
  generate: () => Effect.succeed([]),
  generateRaw: () => Effect.succeed("[]"),
  validateCurriculum: ({ expectedCount }) =>
    Effect.succeed(
      Array.from({ length: expectedCount }, (_, i) => ({
        number: i + 1,
        status: "valid" as const,
        reason: "Sesuai CP."
      }))
    ),
  generateDiscussion: () => Effect.succeed(""),
  streamDiscussion: () => Stream.succeed("")
}

const HandlerLayers = Layer.mergeAll(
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

function createMiddlewareLayer(opts: {
  userId?: string
  rateLimit?: {
    windows: ReadonlyArray<{ windowMs: number; max: number }>
    now?: () => number
  }
  publicBankRateLimit?: PublicBankRateLimitTestOpts
  aiRateLimit?: {
    windows: ReadonlyArray<{ windowMs: number; max: number }>
    now?: () => number
  }
  authLayer?: Layer.Layer<AuthService>
  adminLayer: Layer.Layer<AdminService>
}) {
  const superAdminLayer = SuperAdminAuthorizationLive.pipe(
    Layer.provide(opts.authLayer ?? AuthServiceLive),
    Layer.provide(opts.adminLayer)
  )
  const authMiddlewareLayer = opts.userId
    ? TestAuthorizationLive(opts.userId)
    : AuthorizationLive.pipe(Layer.provide(opts.authLayer ?? AuthServiceLive))
  const rateLayer = opts.rateLimit
    ? createTestGlobalRateLimitLive(opts.rateLimit)
    : GlobalRateLimitLive
  const publicBankRateLayer = opts.publicBankRateLimit
    ? createTestPublicBankIpRateLimitLive(opts.publicBankRateLimit)
    : PublicBankIpRateLimitLive
  const aiRateLayer = opts.aiRateLimit
    ? createTestAiGenerateRateLimitLive(opts.aiRateLimit)
    : AiGenerateRateLimitLive

  return Layer.mergeAll(authMiddlewareLayer, superAdminLayer, rateLayer, aiRateLayer, publicBankRateLayer)
}

const TestDbLayer = createTestDbLayer(db as unknown as AppDb)

export function createHttpApiTestLayer(opts: {
  userId?: string
  authenticated?: boolean
  aiService?: AiService
  rateLimit?: {
    windows: ReadonlyArray<{ windowMs: number; max: number }>
    now?: () => number
  }
  publicBankRateLimit?: PublicBankRateLimitTestOpts
  aiRateLimit?: {
    windows: ReadonlyArray<{ windowMs: number; max: number }>
    now?: () => number
  }
  authLayer?: Layer.Layer<AuthService>
  adminLayer?: Layer.Layer<AdminService>
  adminManageLayer?: Layer.Layer<AdminManageService>
  curriculumLayer?: Layer.Layer<CurriculumService>
  exportServiceLayer?: Layer.Layer<ExportService>
  dbLayer?: Layer.Layer<DbClient | SqlClient>
  analyticsServiceLayer?: Layer.Layer<AnalyticsService>
  bankServiceLayer?: Layer.Layer<BankService>
  classServiceLayer?: Layer.Layer<ClassService>
  gradingServiceLayer?: Layer.Layer<GradingService>
  sessionServiceLayer?: Layer.Layer<SessionService>
  templateServiceLayer?: Layer.Layer<TemplateService>
} = {}) {
  const dbLayer = opts.dbLayer ?? Layer.merge(TestDbLayer, TestSqlLayer)
  const adminLayer = opts.adminLayer ?? AdminServiceLive.pipe(Layer.provide(dbLayer))
  const apiLayer = HttpApiBuilder.api(TeacherExamApi).pipe(
    Layer.provide(HandlerLayers),
    Layer.provide(
      createMiddlewareLayer({
        ...(opts.userId !== undefined ? { userId: opts.userId } : {}),
        ...(opts.rateLimit !== undefined ? { rateLimit: opts.rateLimit } : {}),
        ...(opts.publicBankRateLimit !== undefined
          ? { publicBankRateLimit: opts.publicBankRateLimit }
          : {}),
        ...(opts.aiRateLimit !== undefined ? { aiRateLimit: opts.aiRateLimit } : {}),
        ...(opts.authLayer !== undefined ? { authLayer: opts.authLayer } : {}),
        adminLayer
      })
    )
  )

  return Layer.mergeAll(
    apiLayer,
    createCorsLayer(),
    dbLayer,
    TestAiLayer(opts.aiService ?? defaultTestAiService),
    TestSoalImageModelLive,
    opts.bankServiceLayer ?? BankServiceLive.pipe(Layer.provide(dbLayer)),
    opts.templateServiceLayer ?? TemplateServiceLive.pipe(Layer.provide(dbLayer)),
    opts.classServiceLayer ?? ClassServiceLive.pipe(Layer.provide(dbLayer)),
    opts.sessionServiceLayer ?? SessionServiceLive.pipe(Layer.provide(dbLayer)),
    opts.gradingServiceLayer ?? GradingServiceLive.pipe(Layer.provide(dbLayer)),
    opts.analyticsServiceLayer ?? AnalyticsServiceLive.pipe(Layer.provide(dbLayer)),
    adminLayer,
    opts.adminManageLayer ?? AdminManageServiceLive.pipe(Layer.provide(dbLayer)),
    FilesystemObjectStorageLive.pipe(Layer.provide(NodeContext.layer)),
    opts.exportServiceLayer ?? ExportServiceLive,
    opts.curriculumLayer ?? TestCurriculumLayer(),
    opts.authLayer ?? AuthServiceLive,
    HttpServer.layerContext
  )
}

export function buildTestHandler(opts: Parameters<typeof createHttpApiTestLayer>[0] = {}) {
  const { dispose, handler } = HttpApiBuilder.toWebHandler(createHttpApiTestLayer(opts))

  return {
    request: async (path: string, init?: RequestInit) => {
      const request = new Request(`http://localhost${path}`, init)
      const response = await handler(request)
      const withRateLimit = await attachRateLimitHeaders(response)
      return adjustGenerateResponseStatus(request, await sanitizePublicSessionDecodeError(request, withRateLimit))
    },
    dispose
  }
}

export type { AiClient }
