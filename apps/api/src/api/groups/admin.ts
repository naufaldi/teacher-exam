import * as HttpApiEndpoint from "@effect/platform/HttpApiEndpoint"
import * as HttpApiGroup from "@effect/platform/HttpApiGroup"
import * as HttpApiSchema from "@effect/platform/HttpApiSchema"
import {
  AdminAuditEntrySchema,
  AdminClassSchema,
  AdminConfirmInputSchema,
  AdminExamDetailSchema,
  AdminExamSchema,
  AdminExamVisibilityInputSchema,
  AdminListQuerySchema,
  AdminMaterialSchema,
  AdminOverviewSchema,
  AdminSessionSchema,
  AdminSubmissionSchema,
  AdminUserSchema
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { ApiConflict, ApiNotFound, ApiValidationError422NoDetails } from "../errors/http"
import { GlobalRateLimit } from "../middleware/rate-limit"
import { SuperAdminAuthorization } from "../middleware/super-admin"

const idParam = HttpApiSchema.param("id", Schema.String)

export const AdminGroup = HttpApiGroup.make("admin")
  .add(HttpApiEndpoint.get("adminOverview", "/admin/overview").addSuccess(AdminOverviewSchema))
  .add(
    HttpApiEndpoint.get("adminListUsers", "/admin/users")
      .setUrlParams(AdminListQuerySchema)
      .addSuccess(Schema.Array(AdminUserSchema))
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
      .addSuccess(Schema.Array(AdminExamSchema))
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
      .addSuccess(Schema.Array(AdminClassSchema))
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
      .addSuccess(Schema.Array(AdminSessionSchema))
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
      .addSuccess(Schema.Array(AdminMaterialSchema))
  )
  .add(HttpApiEndpoint.get("adminListAudit", "/admin/audit").addSuccess(Schema.Array(AdminAuditEntrySchema)))
  .middleware(SuperAdminAuthorization)
  .middleware(GlobalRateLimit)
