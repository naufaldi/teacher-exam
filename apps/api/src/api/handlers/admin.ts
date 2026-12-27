import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { ApiConflict, ApiNotFound, ApiValidationError422NoDetails } from "../errors/http"
import { CurrentSuperAdmin } from "../middleware/super-admin"
import {
  type AdminEditLocked,
  type AdminInvalidInput,
  AdminManageService,
  type AdminStaleEdit
} from "../services/admin-manage-service"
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

const stale = (_: AdminStaleEdit) =>
  Effect.fail(new ApiConflict({ error: "Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi." }))

const locked = (e: AdminEditLocked) =>
  Effect.fail(
    new ApiConflict({
      error: e.lock === "attempts" ?
        "Sudah ada jawaban siswa, jadi perubahan ini ditolak agar nilai tetap sah." :
        "Sesi ujian sedang aktif atau terjadwal, jadi perubahan ini ditolak."
    })
  )

const invalid = (e: AdminInvalidInput) =>
  Effect.fail(new ApiValidationError422NoDetails({ error: e.message, code: "VALIDATION_ERROR" }))

const manage = <A, E, R>(f: (svc: AdminManageService["Type"], actorId: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const { userId } = yield* CurrentSuperAdmin
    const svc = yield* AdminManageService
    return yield* f(svc, userId)
  })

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
    .handle(
      "adminListTemplates",
      ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listTemplates(urlParams))
    )
    .handle("adminListAudit", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listAudit(urlParams)))
    .handle("adminUpdateUser", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateTeacher(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e)
          })
        )
      ))
    .handle("adminUpdateExam", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateExam(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e),
            AdminEditLocked: (e) =>
              locked(e)
          })
        )
      ))
    .handle("adminUpdateQuestion", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateQuestion(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e),
            AdminEditLocked: (e) =>
              locked(e),
            AdminInvalidInput: (e) => invalid(e)
          })
        )
      ))
    .handle("adminUpdateClass", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateClass(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e)
          })
        )
      ))
    .handle("adminAddStudent", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.addStudent(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e)
          })
        )
      ))
    .handle("adminUpdateStudent", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateStudent(actorId, path.id, path.studentId, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e)
          })
        )
      ))
    .handle("adminRemoveStudent", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.removeStudent(actorId, path.id, path.studentId, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e),
            AdminEditLocked: (e) =>
              locked(e),
            AdminConfirmationMismatch: (e) =>
              mismatch(e)
          })
        )
      ))
    .handle("adminUpdateTemplate", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateTemplate(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e)
          })
        )
      ))
    .handle("adminDeleteTemplate", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.deleteTemplate(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e),
            AdminConfirmationMismatch: (e) =>
              mismatch(e)
          })
        )
      ))
    .handle("adminDeleteMaterial", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.deleteMaterial(actorId, path.id, payload.confirm).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminConfirmationMismatch: (e) =>
              mismatch(e)
          })
        )
      ))
    .handle("adminRescheduleSession", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.rescheduleSession(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e),
            AdminEditLocked: (e) =>
              locked(e),
            AdminInvalidInput: (e) =>
              invalid(e)
          })
        )
      ))
    .handle("adminCorrectGrade", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.correctGrade(actorId, path.id, payload).pipe(
          Effect.catchTags({
            AdminTargetNotFound: (e) =>
              notFound(e),
            AdminStaleEdit: (e) =>
              stale(e)
          })
        )
      )))
