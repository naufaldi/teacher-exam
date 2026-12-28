import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { ApiValidationError422NoDetails } from "../errors/http"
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
import { conflict, notFound } from "./http-errors"

const validationNoDetails = (error: string) =>
  Effect.fail(new ApiValidationError422NoDetails({ error, code: "VALIDATION_ERROR" }))

const targetNotFound = (e: AdminTargetNotFound) => notFound(`${e.targetType} ${e.id} not found`)

const mismatch = (e: AdminConfirmationMismatch) => validationNoDetails(`Konfirmasi tidak cocok: ketik ${e.expected}`)

const selfProtection = (e: AdminSelfProtection) => conflict(e.reason)

const stale = (_: AdminStaleEdit) => conflict("Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi.")

const locked = (e: AdminEditLocked) =>
  conflict(
    e.lock === "attempts" ?
      "Sudah ada jawaban siswa, jadi perubahan ini ditolak agar nilai tetap sah." :
      "Sesi ujian sedang aktif atau terjadwal, jadi perubahan ini ditolak."
  )

const invalid = (e: AdminInvalidInput) => validationNoDetails(e.message)

const targetErrors = { AdminTargetNotFound: targetNotFound }
const targetMismatchErrors = { ...targetErrors, AdminConfirmationMismatch: mismatch }
const targetMismatchSelfErrors = { ...targetMismatchErrors, AdminSelfProtection: selfProtection }
const targetStaleErrors = { ...targetErrors, AdminStaleEdit: stale }
const targetStaleMismatchErrors = { ...targetStaleErrors, AdminConfirmationMismatch: mismatch }
const targetStaleLockedErrors = { ...targetStaleErrors, AdminEditLocked: locked }
const targetStaleLockedInvalidErrors = { ...targetStaleLockedErrors, AdminInvalidInput: invalid }
const targetStaleLockedMismatchErrors = { ...targetStaleLockedErrors, AdminConfirmationMismatch: mismatch }

const manage = <A, E, R>(f: (svc: AdminManageService["Type"], actorId: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const { userId } = yield* CurrentSuperAdmin
    const svc = yield* AdminManageService
    return yield* f(svc, userId)
  })

const runAdmin = <A, E, R>(f: (svc: AdminService["Type"], userId: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const { userId } = yield* CurrentSuperAdmin
    const svc = yield* AdminService
    return yield* f(svc, userId)
  })

export const AdminLive = HttpApiBuilder.group(TeacherExamApi, "admin", (handlers) =>
  handlers
    .handle("adminOverview", () => Effect.flatMap(AdminService, (svc) => svc.overview()))
    .handle("adminListUsers", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listUsers(urlParams)))
    .handle("adminDeleteUser", ({ path, payload }) =>
      runAdmin((svc, userId) => {
        return svc.deleteUser(userId, path.id, payload.confirm).pipe(Effect.catchTags(targetMismatchSelfErrors))
      }))
    .handle("adminListExams", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listExams(urlParams)))
    .handle("adminGetExam", ({ path }) =>
      Effect.flatMap(AdminService, (svc) => svc.getExam(path.id).pipe(Effect.catchTags(targetErrors))))
    .handle("adminSetExamVisibility", ({ path, payload }) =>
      runAdmin((svc, userId) => {
        return svc.setExamVisibility(userId, path.id, payload.isPublic).pipe(Effect.catchTags(targetErrors))
      }))
    .handle("adminDeleteExam", ({ path, payload }) =>
      runAdmin((svc, userId) => {
        return svc.deleteExam(userId, path.id, payload.confirm).pipe(Effect.catchTags(targetMismatchErrors))
      }))
    .handle("adminListClasses", ({ urlParams }) =>
      Effect.flatMap(AdminService, (svc) => svc.listClasses(urlParams)))
    .handle("adminDeleteClass", ({ path, payload }) =>
      runAdmin((svc, userId) => {
        return svc.deleteClass(userId, path.id, payload.confirm).pipe(Effect.catchTags(targetMismatchErrors))
      }))
    .handle("adminListSessions", ({ urlParams }) => Effect.flatMap(AdminService, (svc) => svc.listSessions(urlParams)))
    .handle("adminCloseSession", ({ path }) =>
      runAdmin((svc, userId) => {
        return svc.closeSession(userId, path.id).pipe(Effect.catchTags(targetErrors))
      }))
    .handle("adminListSubmissions", ({ path }) =>
      Effect.flatMap(AdminService, (svc) =>
        svc.listSubmissions(path.id).pipe(Effect.catchTags(targetErrors))))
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
        svc.updateTeacher(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleErrors))
      ))
    .handle("adminUpdateExam", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateExam(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleLockedErrors))
      ))
    .handle("adminUpdateQuestion", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateQuestion(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleLockedInvalidErrors))
      ))
    .handle("adminUpdateClass", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateClass(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleErrors))
      ))
    .handle("adminAddStudent", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.addStudent(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleErrors))
      ))
    .handle("adminUpdateStudent", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateStudent(actorId, path.id, path.studentId, payload).pipe(Effect.catchTags(targetStaleErrors))
      ))
    .handle("adminRemoveStudent", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.removeStudent(actorId, path.id, path.studentId, payload)
          .pipe(Effect.catchTags(targetStaleLockedMismatchErrors))
      ))
    .handle("adminUpdateTemplate", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.updateTemplate(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleErrors))
      ))
    .handle("adminDeleteTemplate", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.deleteTemplate(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleMismatchErrors))
      ))
    .handle("adminDeleteMaterial", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.deleteMaterial(actorId, path.id, payload.confirm).pipe(Effect.catchTags(targetMismatchErrors))
      ))
    .handle("adminRescheduleSession", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.rescheduleSession(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleLockedInvalidErrors))
      ))
    .handle("adminCorrectGrade", ({ path, payload }) =>
      manage((svc, actorId) =>
        svc.correctGrade(actorId, path.id, payload).pipe(Effect.catchTags(targetStaleErrors))
      )))
