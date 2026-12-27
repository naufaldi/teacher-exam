import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { ApiConflict, ApiNotFound, ApiValidationError422NoDetails } from "../errors/http"
import { CurrentSuperAdmin } from "../middleware/super-admin"
import {
  type AdminConfirmationMismatch,
  type AdminSelfProtection,
  AdminService,
  type AdminTargetNotFound
} from "../services/admin-service"

const notFound = (e: AdminTargetNotFound) =>
  Effect.fail(new ApiNotFound({ error: `${e.targetType} ${e.id} not found`, code: "NOT_FOUND" }))

const mismatch = (e: AdminConfirmationMismatch) =>
  Effect.fail(
    new ApiValidationError422NoDetails({
      error: `Konfirmasi tidak cocok: ketik ${e.expected}`,
      code: "VALIDATION_ERROR"
    })
  )

const selfProtection = (e: AdminSelfProtection) => Effect.fail(new ApiConflict({ error: e.reason }))

export const AdminLive = HttpApiBuilder.group(TeacherExamApi, "admin", (handlers) =>
  handlers
    .handle("adminOverview", () => Effect.flatMap(AdminService, (svc) => svc.overview()))
    .handle("adminListUsers", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listUsers(urlParams)))
    .handle("adminDeleteUser", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentSuperAdmin
        const svc = yield* AdminService
        return yield* svc.deleteUser(userId, path.id, payload.confirm).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) => notFound(e),
            AdminConfirmationMismatch: (e) => mismatch(e),
            AdminSelfProtection: (e) => selfProtection(e)
          })
        )
      }))
    .handle("adminListExams", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listExams(urlParams)))
    .handle("adminGetExam", ({ path }) =>
      Effect.flatMap(AdminService, (svc) =>
        svc.getExam(path.id).pipe(Effect.catchTag("AdminTargetNotFound", (e) =>
          notFound(e)))))
    .handle("adminSetExamVisibility", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentSuperAdmin
        const svc = yield* AdminService
        return yield* svc.setExamVisibility(userId, path.id, payload.isPublic).pipe(
          Effect.catchTag("AdminTargetNotFound", (e) =>
            notFound(e))
        )
      }))
    .handle("adminDeleteExam", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentSuperAdmin
        const svc = yield* AdminService
        return yield* svc.deleteExam(userId, path.id, payload.confirm).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) => notFound(e),
            AdminConfirmationMismatch: (e) => mismatch(e)
          })
        )
      }))
    .handle("adminListClasses", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listClasses(urlParams)))
    .handle("adminDeleteClass", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentSuperAdmin
        const svc = yield* AdminService
        return yield* svc.deleteClass(userId, path.id, payload.confirm).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) => notFound(e),
            AdminConfirmationMismatch: (e) => mismatch(e)
          })
        )
      }))
    .handle("adminListSessions", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listSessions(urlParams)))
    .handle("adminCloseSession", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentSuperAdmin
        const svc = yield* AdminService
        return yield* svc.closeSession(userId, path.id).pipe(
          Effect.catchTag("AdminTargetNotFound", (e) => notFound(e))
        )
      }))
    .handle("adminListSubmissions", ({ path }) =>
      Effect.flatMap(AdminService, (svc) =>
        svc.listSubmissions(path.id).pipe(Effect.catchTag("AdminTargetNotFound", (e) =>
          notFound(e)))))
    .handle("adminListMaterials", ({ urlParams }) =>
      Effect.flatMap(AdminService, (svc) =>
        svc.listMaterials(urlParams)))
    .handle("adminListAudit", () => Effect.flatMap(AdminService, (svc) => svc.listAudit())))
