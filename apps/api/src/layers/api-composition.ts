import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import type { SqlClient } from "@effect/sql/SqlClient"
import { Layer } from "effect"
import { createCorsLayer } from "../api/cors"
import { TeacherExamApi } from "../api/definition"
import { AccountLive } from "../api/handlers/account"
import { AdminLive } from "../api/handlers/admin"
import { AiLive } from "../api/handlers/ai"
import { AnalyticsLive } from "../api/handlers/analytics"
import { BankLive } from "../api/handlers/bank"
import { BankPublicLive } from "../api/handlers/bank-public"
import { ClassesLive } from "../api/handlers/classes"
import { CurriculumLive } from "../api/handlers/curriculum"
import { DevAuthLive } from "../api/handlers/dev-auth"
import { ExamsLive } from "../api/handlers/exams"
import { ExportsLive, PublicExportsLive } from "../api/handlers/export"
import { HealthLive } from "../api/handlers/health"
import { MeLive } from "../api/handlers/me"
import { PublicExamsLive } from "../api/handlers/public-exams"
import { QuestionsLive } from "../api/handlers/questions"
import { ResultsLive } from "../api/handlers/results"
import { PublicSessionsLive, SessionsLive } from "../api/handlers/sessions"
import { TemplatesLive } from "../api/handlers/templates"
import { AuthorizationLive } from "../api/middleware/auth"
import { PublicBankIpRateLimitLive } from "../api/middleware/ip-rate-limit"
import { AiGenerateRateLimitLive, GlobalRateLimitLive } from "../api/middleware/rate-limit"
import { SuperAdminAuthorizationLive } from "../api/middleware/super-admin"
import { AdminManageServiceLive } from "../api/services/admin-manage-service"
import { AdminServiceLive } from "../api/services/admin-service"
import { AiLayer } from "../api/services/ai"
import { AnalyticsServiceLive } from "../api/services/analytics-service"
import { AppConfigLive } from "../api/services/app-config"
import { AuthServiceLive } from "../api/services/auth-service"
import { BankServiceLive } from "../api/services/bank-service"
import { ClassServiceLive } from "../api/services/class-service"
import type { DbClient } from "../api/services/db"
import { ExportServiceLive } from "../api/services/export-service"
import { GradingServiceLive } from "../api/services/grading-service"
import { SessionServiceLive } from "../api/services/session-service"
import { SoalImageModelLive } from "../api/services/soal-image-model"
import { TemplateServiceLive } from "../api/services/template-service"

type DatabaseServices = DbClient | SqlClient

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

export function makeCoreLive(dbLayer: Layer.Layer<DatabaseServices, never, never>) {
  return Layer.mergeAll(
    AppConfigLive,
    dbLayer,
    AuthServiceLive,
    BankServiceLive.pipe(Layer.provide(dbLayer)),
    TemplateServiceLive.pipe(Layer.provide(dbLayer)),
    ClassServiceLive.pipe(Layer.provide(dbLayer)),
    SessionServiceLive.pipe(Layer.provide(dbLayer)),
    GradingServiceLive.pipe(Layer.provide(dbLayer)),
    AnalyticsServiceLive.pipe(Layer.provide(dbLayer)),
    AdminServiceLive.pipe(Layer.provide(dbLayer)),
    AdminManageServiceLive.pipe(Layer.provide(dbLayer)),
    ExportServiceLive
  )
}

export function makeApiLayer<CoreOut, CoreError, CoreReq, SupportingOut, SupportingError, SupportingReq>(
  coreLive: Layer.Layer<CoreOut, CoreError, CoreReq>,
  supportingLive: Layer.Layer<SupportingOut, SupportingError, SupportingReq>
) {
  const MiddlewareLive = Layer.mergeAll(
    AuthorizationLive,
    SuperAdminAuthorizationLive,
    GlobalRateLimitLive,
    AiGenerateRateLimitLive,
    PublicBankIpRateLimitLive
  ).pipe(Layer.provideMerge(coreLive))

  return HttpApiBuilder.api(TeacherExamApi).pipe(
    Layer.provide(HandlersLive),
    Layer.provide(MiddlewareLive),
    Layer.provide(AiLayer),
    Layer.provide(SoalImageModelLive),
    Layer.provideMerge(createCorsLayer()),
    Layer.provideMerge(supportingLive),
    Layer.provideMerge(coreLive)
  )
}
