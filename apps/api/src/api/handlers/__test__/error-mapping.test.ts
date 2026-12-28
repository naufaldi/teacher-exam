import type { Context } from "effect"
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { ExamNotFoundError } from "../../../errors"
import { buildTestHandler } from "../../__test__/test-harness"
import {
  AdminEditLocked,
  AdminInvalidInput,
  AdminManageService,
  type AdminManageServiceApi,
  AdminStaleEdit
} from "../../services/admin-manage-service"
import {
  AdminConfirmationMismatch,
  AdminSelfProtection,
  AdminService,
  type AdminServiceApi,
  AdminTargetNotFound
} from "../../services/admin-service"
import { AnalyticsService, ClassForbiddenError } from "../../services/analytics-service"
import { TestAuthServiceLayer } from "../../services/auth-service"
import { BankBuildError, BankNotFoundError, BankService } from "../../services/bank-service"
import {
  ClassNotFoundError as ClassRecordNotFoundError,
  ClassSaveError,
  ClassService,
  StudentNotFoundError
} from "../../services/class-service"
import {
  GradingSaveError,
  GradingService,
  ResultNotFoundError,
  SessionNotFoundError as GradingSessionNotFoundError
} from "../../services/grading-service"
import {
  ExamNotFinalError,
  SessionAlreadySubmittedError,
  SessionClosedError,
  SessionNotOpenError,
  SessionSaveError,
  SessionService,
  SessionStudentNotFoundError,
  SessionWindowInvalidError
} from "../../services/session-service"
import { TemplateNotFoundError, TemplateSaveError, TemplateService } from "../../services/template-service"

const unused = () => Effect.die(new Error("unused in error-mapping contract test"))

const fakeService = <I, S extends object>(tag: Context.Tag<I, S>, overrides: Partial<S>): Layer.Layer<I> =>
  Layer.succeed(
    tag,
    new Proxy(overrides, {
      get: (target, prop) => prop in target ? target[prop as keyof S] : unused
    }) as S
  )

const failWith = (error: unknown) => () => Effect.fail(error as never)

const svc = <I, S extends object>(key: string, tag: Context.Tag<I, S>, method: keyof S, error: unknown) => ({
  [key]: fakeService(tag, { [method]: failWith(error) } as Partial<S>)
})

const notFoundBody = (error: string) => ({ error, code: "NOT_FOUND", _tag: "ApiNotFound" })
const forbiddenBody = (message: string) => ({ error: "Forbidden", message, _tag: "ApiForbidden" })
const databaseBody = (error: string) => ({ error, code: "DATABASE_ERROR", _tag: "ApiDatabaseError" })
const badRequestBody = (error: string) => ({ error, code: "BAD_REQUEST", _tag: "ApiBadRequest" })
const conflictBody = (error: string) => ({ error, _tag: "ApiConflict" })
const unavailableBody = (error: string, code: string) => ({ error, code, _tag: "ApiSessionUnavailable" })
const validationBody = (details: string) => ({
  error: "Validation failed",
  code: "VALIDATION_ERROR",
  details,
  _tag: "ApiValidationError422"
})
const validationNoDetailsBody = (error: string) => ({
  error,
  code: "VALIDATION_ERROR",
  _tag: "ApiValidationError422NoDetails"
})

const VERSION = "2026-12-01T00:00:00.000Z"
const CLASS_INPUT = {
  name: "Kelas 5A",
  schoolName: "SDN Jakarta",
  academicYear: "2025/2026",
  defaultExamType: "formatif"
}
const SESSION_INPUT = {
  classId: "cls-1",
  opensAt: "2026-12-01T01:00:00.000Z",
  closesAt: "2026-12-01T03:00:00.000Z",
  durationMinutes: 90
}
const RESCHEDULE_INPUT = {
  expectedUpdatedAt: VERSION,
  opensAt: "2026-12-01T00:00:00.000Z",
  closesAt: "2026-12-01T02:00:00.000Z"
}
const TEMPLATE_INPUT = {
  name: "Template baru",
  config: {
    subject: "ipas",
    grade: 5,
    difficulty: "sedang",
    topics: ["Energi", "Gerak"],
    reviewMode: "fast",
    examType: "latihan",
    totalSoal: 20,
    composition: { mcqSingle: 15, mcqMulti: 0, trueFalse: 5 }
  }
}

const adminAuthLayer = TestAuthServiceLayer({
  getSession: (headers) =>
    headers.get("cookie") === "better-auth.session_token=owner"
      ? Effect.succeed({
        user: { id: "owner", email: "owner@synthetic.test" },
        session: { id: "s-owner", userId: "owner" }
      })
      : Effect.succeed(null)
})

const adminBase = {
  userId: undefined,
  authenticated: false,
  authLayer: adminAuthLayer,
  adminLayer: fakeService(AdminService, {
    requireSuperAdmin: (userId: string) => Effect.succeed({ userId })
  }),
  adminManageLayer: fakeService(AdminManageService, {})
}

const adminSvc = (method: string, error: unknown) => ({
  ...adminBase,
  adminLayer: fakeService(AdminService, {
    requireSuperAdmin: (userId: string) => Effect.succeed({ userId }),
    [method]: failWith(error)
  } as Partial<AdminServiceApi>)
})

const adminManage = (method: string, error: unknown) => ({
  ...adminBase,
  adminManageLayer: fakeService(AdminManageService, {
    [method]: failWith(error)
  } as Partial<AdminManageServiceApi>)
})

type ErrorCase = {
  name: string
  method?: string
  path: string
  body?: unknown
  public?: boolean
  admin?: boolean
  options?: Record<string, unknown>
  status: number
  expected: Record<string, unknown>
}

async function expectCase(c: ErrorCase) {
  const handler = buildTestHandler({
    ...(c.public ? { authenticated: false } : { userId: "teacher-1" }),
    rateLimit: { windows: [{ windowMs: 60_000, max: 10_000 }] },
    publicBankRateLimit: { windows: [{ windowMs: 60_000, max: 10_000 }] },
    ...c.options
  } as never)
  try {
    const headers: Record<string, string> = {}
    if (c.admin) headers["cookie"] = "better-auth.session_token=owner"
    if (c.body !== undefined) headers["content-type"] = "application/json"
    const res = await handler.request(c.path, {
      method: c.method ?? (c.body !== undefined ? "POST" : "GET"),
      ...(c.body !== undefined ? { body: JSON.stringify(c.body) } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {})
    })
    expect(res.status).toBe(c.status)
    expect(await res.json()).toEqual(c.expected)
  } finally {
    handler.dispose()
  }
}

const errorCases: Array<ErrorCase> = [
  {
    name: "createClass maps ClassSaveError to 500",
    path: "/api/classes",
    body: CLASS_INPUT,
    options: svc("classServiceLayer", ClassService, "create", new ClassSaveError({ cause: "No row returned" })),
    status: 500,
    expected: databaseBody("Class save failed: No row returned")
  },
  {
    name: "updateClass maps ClassNotFoundError to 404",
    method: "PATCH",
    path: "/api/classes/cls-1",
    body: CLASS_INPUT,
    options: svc("classServiceLayer", ClassService, "update", new ClassRecordNotFoundError({ id: "cls-1" })),
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "removeStudent maps StudentNotFoundError to 404",
    method: "DELETE",
    path: "/api/classes/cls-1/students/stu-1",
    options: svc("classServiceLayer", ClassService, "removeStudent", new StudentNotFoundError({ id: "stu-1" })),
    status: 404,
    expected: notFoundBody("Student stu-1 not found")
  },
  {
    name: "createTemplate maps TemplateSaveError to 500",
    path: "/api/templates",
    body: TEMPLATE_INPUT,
    options: svc(
      "templateServiceLayer",
      TemplateService,
      "create",
      new TemplateSaveError({ cause: "No row returned" })
    ),
    status: 500,
    expected: databaseBody("Template save failed: No row returned")
  },
  {
    name: "updateTemplate maps TemplateNotFoundError to 404",
    method: "PATCH",
    path: "/api/templates/tpl-1",
    body: { name: "baru" },
    options: svc("templateServiceLayer", TemplateService, "update", new TemplateNotFoundError({ id: "tpl-1" })),
    status: 404,
    expected: notFoundBody("Template tpl-1 not found")
  },
  {
    name: "listResultsByExam maps ExamNotFoundError to 403",
    path: "/api/exams/exam-1/results",
    options: svc(
      "gradingServiceLayer",
      GradingService,
      "listResultsByExam",
      new ExamNotFoundError({ examId: "exam-1" })
    ),
    status: 403,
    expected: forbiddenBody("Exam exam-1 not owned")
  },
  {
    name: "gradeSession maps SessionNotFoundError to 404",
    method: "POST",
    path: "/api/sessions/ses-1/grade",
    options: svc(
      "gradingServiceLayer",
      GradingService,
      "gradeSession",
      new GradingSessionNotFoundError({ sessionId: "ses-1" })
    ),
    status: 404,
    expected: notFoundBody("Session ses-1 not found")
  },
  {
    name: "gradeSession maps GradingSaveError to 500",
    method: "POST",
    path: "/api/sessions/ses-1/grade",
    options: svc(
      "gradingServiceLayer",
      GradingService,
      "gradeSession",
      new GradingSaveError({ cause: "No row returned" })
    ),
    status: 500,
    expected: databaseBody("Grading save failed: No row returned")
  },
  {
    name: "getResult maps ResultNotFoundError to 404",
    path: "/api/results/res-1",
    options: svc("gradingServiceLayer", GradingService, "getResult", new ResultNotFoundError({ resultId: "res-1" })),
    status: 404,
    expected: notFoundBody("Result res-1 not found")
  },
  {
    name: "createSession maps ExamNotFoundError to 404",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: svc("sessionServiceLayer", SessionService, "createSession", new ExamNotFoundError({ examId: "exam-1" })),
    status: 404,
    expected: notFoundBody("Exam exam-1 not found")
  },
  {
    name: "createSession maps ExamNotFinalError to 400",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: svc("sessionServiceLayer", SessionService, "createSession", new ExamNotFinalError({ examId: "exam-1" })),
    status: 400,
    expected: { error: "Exam exam-1 is not final", code: "EXAM_NOT_FINAL", _tag: "ApiExamNotFinal" }
  },
  {
    name: "createSession maps SessionWindowInvalidError to 400",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: svc(
      "sessionServiceLayer",
      SessionService,
      "createSession",
      new SessionWindowInvalidError({ reason: "Jadwal tidak valid" })
    ),
    status: 400,
    expected: badRequestBody("Jadwal tidak valid")
  },
  {
    name: "createSession maps SessionSaveError to 500",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: svc(
      "sessionServiceLayer",
      SessionService,
      "createSession",
      new SessionSaveError({ cause: "No row returned" })
    ),
    status: 500,
    expected: databaseBody("Session save failed: No row returned")
  },
  {
    name: "getPublicSession maps a missing session to 404",
    path: "/api/sessions/ABC123",
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        getPublicSession: () => Effect.succeed(null)
      })
    },
    status: 404,
    expected: notFoundBody("Session not found")
  },
  {
    name: "startSession maps SessionStudentNotFoundError to 404",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: svc(
      "sessionServiceLayer",
      SessionService,
      "startSession",
      new SessionStudentNotFoundError({ token: "tok" })
    ),
    status: 404,
    expected: notFoundBody("Enrollment not found")
  },
  {
    name: "startSession maps SessionNotOpenError to 403",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: svc("sessionServiceLayer", SessionService, "startSession", new SessionNotOpenError({ code: "ABC123" })),
    status: 403,
    expected: unavailableBody("Sesi ujian belum dibuka", "SESSION_NOT_OPEN")
  },
  {
    name: "startSession maps SessionClosedError to 403",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: svc("sessionServiceLayer", SessionService, "startSession", new SessionClosedError({ code: "ABC123" })),
    status: 403,
    expected: unavailableBody("Sesi ujian sudah ditutup", "SESSION_CLOSED")
  },
  {
    name: "startSession maps SessionSaveError to 400",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: svc(
      "sessionServiceLayer",
      SessionService,
      "startSession",
      new SessionSaveError({ cause: "No row returned" })
    ),
    status: 400,
    expected: badRequestBody("Enroll failed: No row returned")
  },
  {
    name: "saveSessionAnswers maps SessionAlreadySubmittedError to 409",
    method: "PUT",
    path: "/api/sessions/ABC123/answers",
    body: { token: "tok", answers: { "q-1": { _tag: "mcq_single", answer: "b" } } },
    public: true,
    options: svc(
      "sessionServiceLayer",
      SessionService,
      "saveAnswers",
      new SessionAlreadySubmittedError({ token: "tok" })
    ),
    status: 409,
    expected: conflictBody("Session already submitted")
  },
  {
    name: "getClassAnalytics maps ClassForbiddenError to 403",
    path: "/api/analytics/classes/cls-1",
    options: svc(
      "analyticsServiceLayer",
      AnalyticsService,
      "getClassAnalytics",
      new ClassForbiddenError({ classId: "cls-1" })
    ),
    status: 403,
    expected: forbiddenBody("Class cls-1 not owned")
  },
  {
    name: "updateBankSheet maps BankNotFoundError to 404",
    method: "PATCH",
    path: "/api/bank/sheets/bank-1",
    body: { isPublic: true },
    options: svc("bankServiceLayer", BankService, "updateSheet", new BankNotFoundError({ id: "bank-1" })),
    status: 404,
    expected: notFoundBody("Bank sheet bank-1 not found")
  },
  {
    name: "useBankSheet maps BankBuildError to 422",
    path: "/api/bank/use-sheet",
    body: { sourceExamId: "exam-1" },
    options: svc(
      "bankServiceLayer",
      BankService,
      "useSheet",
      new BankBuildError({ code: "TOO_FEW", message: "Materi kurang" })
    ),
    status: 422,
    expected: validationBody("Materi kurang")
  },
  {
    name: "adminGetExam maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/exams/exam-1",
    options: adminSvc("getExam", new AdminTargetNotFound({ targetType: "exam", id: "exam-1" })),
    status: 404,
    expected: notFoundBody("exam exam-1 not found")
  },
  {
    name: "adminDeleteExam maps AdminConfirmationMismatch to 422",
    admin: true,
    path: "/api/admin/exams/exam-1/delete",
    body: { confirm: "salah" },
    options: adminSvc("deleteExam", new AdminConfirmationMismatch({ expected: "Judul" })),
    status: 422,
    expected: validationNoDetailsBody("Konfirmasi tidak cocok: ketik Judul")
  },
  {
    name: "adminDeleteUser maps AdminSelfProtection to 409",
    admin: true,
    path: "/api/admin/users/guru-2/delete",
    body: { confirm: "guru@test" },
    options: adminSvc("deleteUser", new AdminSelfProtection({ reason: "Tidak bisa menghapus diri sendiri" })),
    status: 409,
    expected: conflictBody("Tidak bisa menghapus diri sendiri")
  },
  {
    name: "adminUpdateStudent maps AdminStaleEdit to 409",
    admin: true,
    path: "/api/admin/classes/cls-1/students/stu-1/update",
    body: { expectedUpdatedAt: VERSION, name: "Tono", identifier: null },
    options: adminManage("updateStudent", new AdminStaleEdit({ targetType: "student", id: "stu-1" })),
    status: 409,
    expected: conflictBody("Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi.")
  },
  {
    name: "adminUpdateExam maps AdminEditLocked attempts to 409",
    admin: true,
    path: "/api/admin/exams/exam-1/update",
    body: {
      expectedUpdatedAt: VERSION,
      title: "Judul",
      instructions: null,
      schoolName: null,
      academicYear: null,
      examType: "formatif",
      examDate: null,
      semester: null
    },
    options: adminManage("updateExam", new AdminEditLocked({ lock: "attempts" })),
    status: 409,
    expected: conflictBody("Sudah ada jawaban siswa, jadi perubahan ini ditolak agar nilai tetap sah.")
  },
  {
    name: "adminRescheduleSession maps AdminEditLocked active_session to 409",
    admin: true,
    path: "/api/admin/sessions/ses-1/reschedule",
    body: RESCHEDULE_INPUT,
    options: adminManage("rescheduleSession", new AdminEditLocked({ lock: "active_session" })),
    status: 409,
    expected: conflictBody("Sesi ujian sedang aktif atau terjadwal, jadi perubahan ini ditolak.")
  },
  {
    name: "adminUpdateQuestion maps AdminInvalidInput to 422",
    admin: true,
    path: "/api/admin/questions/q-1/update",
    body: { expectedUpdatedAt: VERSION, changes: { text: "Baru?" } },
    options: adminManage("updateQuestion", new AdminInvalidInput({ message: "Soal tidak valid" })),
    status: 422,
    expected: validationNoDetailsBody("Soal tidak valid")
  }
]

describe("API handler error mapping contract", () => {
  for (const c of errorCases) {
    it(c.name, async () => {
      await expectCase(c)
    })
  }
})
