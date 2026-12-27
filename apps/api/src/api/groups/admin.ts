import * as HttpApiEndpoint from "@effect/platform/HttpApiEndpoint"
import * as HttpApiGroup from "@effect/platform/HttpApiGroup"
import * as HttpApiSchema from "@effect/platform/HttpApiSchema"
import {
  AdminAuditEntrySchema,
  AdminClassSchema,
  AdminConfirmInputSchema,
  AdminCorrectGradeInputSchema,
  AdminExamDetailSchema,
  AdminExamSchema,
  AdminExamVisibilityInputSchema,
  AdminListQuerySchema,
  AdminMaterialSchema,
  AdminOverviewSchema,
  AdminPageSchema,
  AdminRescheduleSessionInputSchema,
  AdminSessionSchema,
  AdminStudentInputSchema,
  AdminSubmissionSchema,
  AdminTemplateSchema,
  AdminUpdateClassInputSchema,
  AdminUpdateExamInputSchema,
  AdminUpdateQuestionInputSchema,
  AdminUpdateTeacherInputSchema,
  AdminUpdateTemplateInputSchema,
  AdminUserSchema,
  AdminVersionedConfirmInputSchema
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { ApiConflict, ApiNotFound, ApiValidationError422NoDetails } from "../errors/http"
import { GlobalRateLimit } from "../middleware/rate-limit"
import { SuperAdminAuthorization } from "../middleware/super-admin"

const idParam = HttpApiSchema.param("id", Schema.String)
const studentParam = HttpApiSchema.param("studentId", Schema.String)

export const AdminGroup = HttpApiGroup.make("admin")
  .add(HttpApiEndpoint.get("adminOverview", "/admin/overview").addSuccess(AdminOverviewSchema))
  .add(
    HttpApiEndpoint.get("adminListUsers", "/admin/users")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(AdminPageSchema(AdminUserSchema))
  )
  .add(
    HttpApiEndpoint.post("adminDeleteUser")`/admin/users/${idParam}/delete`
      .setPayload(AdminConfirmInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.get("adminListExams", "/admin/exams")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(AdminPageSchema(AdminExamSchema))
  )
  .add(
    HttpApiEndpoint.get("adminGetExam")`/admin/exams/${idParam}`
      .addSuccess(AdminExamDetailSchema)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.post("adminSetExamVisibility")`/admin/exams/${idParam}/visibility`
      .setPayload(AdminExamVisibilityInputSchema)
      .addSuccess(AdminExamSchema)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.post("adminDeleteExam")`/admin/exams/${idParam}/delete`
      .setPayload(AdminConfirmInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.get("adminListClasses", "/admin/classes")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(AdminPageSchema(AdminClassSchema))
  )
  .add(
    HttpApiEndpoint.post("adminDeleteClass")`/admin/classes/${idParam}/delete`
      .setPayload(AdminConfirmInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.get("adminListSessions", "/admin/sessions")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(AdminPageSchema(AdminSessionSchema))
  )
  .add(
    HttpApiEndpoint.post("adminCloseSession")`/admin/sessions/${idParam}/close`
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.get("adminListSubmissions")`/admin/sessions/${idParam}/submissions`
      .addSuccess(Schema.Array(AdminSubmissionSchema))
      .addError(ApiNotFound, { status: 404 })
  )
  .add(
    HttpApiEndpoint.get("adminListMaterials", "/admin/materials")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(AdminPageSchema(AdminMaterialSchema))
  )
  .add(
    HttpApiEndpoint.get("adminListTemplates", "/admin/templates")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(AdminPageSchema(AdminTemplateSchema))
  )
  .add(
    HttpApiEndpoint.get("adminListAudit", "/admin/audit")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(AdminPageSchema(AdminAuditEntrySchema))
  )
  .add(
    HttpApiEndpoint.post("adminUpdateUser")`/admin/users/${idParam}/update`
      .setPayload(AdminUpdateTeacherInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
  )
  .add(
    HttpApiEndpoint.post("adminUpdateExam")`/admin/exams/${idParam}/update`
      .setPayload(AdminUpdateExamInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
  )
  .add(
    HttpApiEndpoint.post("adminUpdateQuestion")`/admin/questions/${idParam}/update`
      .setPayload(AdminUpdateQuestionInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.post("adminUpdateClass")`/admin/classes/${idParam}/update`
      .setPayload(AdminUpdateClassInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
  )
  .add(
    HttpApiEndpoint.post("adminAddStudent")`/admin/classes/${idParam}/students`
      .setPayload(AdminStudentInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
  )
  .add(
    HttpApiEndpoint.post("adminUpdateStudent")`/admin/classes/${idParam}/students/${studentParam}/update`
      .setPayload(AdminStudentInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
  )
  .add(
    HttpApiEndpoint.post("adminRemoveStudent")`/admin/classes/${idParam}/students/${studentParam}/delete`
      .setPayload(AdminVersionedConfirmInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.post("adminUpdateTemplate")`/admin/templates/${idParam}/update`
      .setPayload(AdminUpdateTemplateInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
  )
  .add(
    HttpApiEndpoint.post("adminDeleteTemplate")`/admin/templates/${idParam}/delete`
      .setPayload(AdminVersionedConfirmInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.post("adminDeleteMaterial")`/admin/materials/${idParam}/delete`
      .setPayload(AdminConfirmInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.post("adminRescheduleSession")`/admin/sessions/${idParam}/reschedule`
      .setPayload(AdminRescheduleSessionInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
      .addError(ApiValidationError422NoDetails, { status: 422 })
  )
  .add(
    HttpApiEndpoint.post("adminCorrectGrade")`/admin/results/${idParam}/correct`
      .setPayload(AdminCorrectGradeInputSchema)
      .addSuccess(Schema.Void)
      .addError(ApiNotFound, { status: 404 })
      .addError(ApiConflict, { status: 409 })
  )
  .middleware(SuperAdminAuthorization)
  .middleware(GlobalRateLimit)
