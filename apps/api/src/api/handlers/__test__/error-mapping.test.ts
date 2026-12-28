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
  AdminAccessDenied,
  AdminConfirmationMismatch,
  AdminSelfProtection,
  AdminService,
  type AdminServiceApi,
  AdminTargetNotFound
} from "../../services/admin-service"
import {
  AnalyticsService,
  ClassForbiddenError,
  ClassNotFoundError as AnalyticsClassNotFoundError,
  ExamForbiddenError
} from "../../services/analytics-service"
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
  ClassNotFoundError as SessionClassNotFoundError,
  ExamNotFinalError,
  SessionAlreadySubmittedError,
  SessionClosedError,
  SessionNotFoundError,
  SessionNotOpenError,
  SessionSaveError,
  SessionService,
  SessionStudentNotFoundError,
  SessionWindowInvalidError,
  TeacherSessionNotFoundError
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
const STUDENT_INPUT = { expectedUpdatedAt: VERSION, name: "Tono", identifier: null }
const RESCHEDULE_INPUT = {
  expectedUpdatedAt: VERSION,
  opensAt: "2026-12-01T00:00:00.000Z",
  closesAt: "2026-12-01T02:00:00.000Z"
}
const ANSWERS = { "q-1": { _tag: "mcq_single", answer: "b" } }
const GRADE_VALUE = {
  score: 90,
  correctCount: 9,
  answers: [{ questionId: "q-1", number: 1, type: "mcq_single", isCorrect: true }]
}
const TEMPLATE_CONFIG = {
  subject: "ipas",
  grade: 5,
  difficulty: "sedang",
  topics: ["Energi", "Gerak"],
  reviewMode: "fast",
  examType: "latihan",
  totalSoal: 20,
  composition: { mcqSingle: 15, mcqMulti: 0, trueFalse: 5 }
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

const adminOptions = (
  admin: Partial<AdminServiceApi>,
  manage: Partial<AdminManageServiceApi> = {}
) => ({
  userId: undefined,
  authenticated: false,
  authLayer: adminAuthLayer,
  adminLayer: fakeService(AdminService, {
    requireSuperAdmin: (userId: string) =>
      userId === "owner"
        ? Effect.succeed({ userId })
        : Effect.fail(new AdminAccessDenied({ userId })),
    ...admin
  }),
  adminManageLayer: fakeService(AdminManageService, manage)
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

const classesCases: Array<ErrorCase> = [
  {
    name: "createClass maps ClassSaveError to 500",
    path: "/api/classes",
    body: CLASS_INPUT,
    options: {
      classServiceLayer: fakeService(ClassService, {
        create: failWith(new ClassSaveError({ cause: "No row returned" }))
      })
    },
    status: 500,
    expected: databaseBody("Class save failed: No row returned")
  },
  {
    name: "updateClass maps ClassNotFoundError to 404",
    method: "PATCH",
    path: "/api/classes/cls-1",
    body: CLASS_INPUT,
    options: {
      classServiceLayer: fakeService(ClassService, {
        update: failWith(new ClassRecordNotFoundError({ id: "cls-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "deleteClass maps ClassNotFoundError to 404",
    method: "DELETE",
    path: "/api/classes/cls-1",
    options: {
      classServiceLayer: fakeService(ClassService, {
        remove: failWith(new ClassRecordNotFoundError({ id: "cls-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "listStudents maps ClassNotFoundError to 404",
    path: "/api/classes/cls-1/students",
    options: {
      classServiceLayer: fakeService(ClassService, {
        listStudents: failWith(new ClassRecordNotFoundError({ id: "cls-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "bulkCreateStudents maps ClassNotFoundError to 404",
    path: "/api/classes/cls-1/students",
    body: { students: [{ name: "Budi" }] },
    options: {
      classServiceLayer: fakeService(ClassService, {
        bulkCreateStudents: failWith(new ClassRecordNotFoundError({ id: "cls-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "removeStudent maps ClassNotFoundError to 404",
    method: "DELETE",
    path: "/api/classes/cls-1/students/stu-1",
    options: {
      classServiceLayer: fakeService(ClassService, {
        removeStudent: failWith(new ClassRecordNotFoundError({ id: "cls-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "removeStudent maps StudentNotFoundError to 404",
    method: "DELETE",
    path: "/api/classes/cls-1/students/stu-1",
    options: {
      classServiceLayer: fakeService(ClassService, {
        removeStudent: failWith(new StudentNotFoundError({ id: "stu-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Student stu-1 not found")
  }
]

const templateCases: Array<ErrorCase> = [
  {
    name: "createTemplate maps TemplateSaveError to 500",
    path: "/api/templates",
    body: { name: "Template baru", config: TEMPLATE_CONFIG },
    options: {
      templateServiceLayer: fakeService(TemplateService, {
        create: failWith(new TemplateSaveError({ cause: "No row returned" }))
      })
    },
    status: 500,
    expected: databaseBody("Template save failed: No row returned")
  },
  {
    name: "updateTemplate maps TemplateNotFoundError to 404",
    method: "PATCH",
    path: "/api/templates/tpl-1",
    body: { name: "baru" },
    options: {
      templateServiceLayer: fakeService(TemplateService, {
        update: failWith(new TemplateNotFoundError({ id: "tpl-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Template tpl-1 not found")
  },
  {
    name: "deleteTemplate maps TemplateNotFoundError to 404",
    method: "DELETE",
    path: "/api/templates/tpl-1",
    options: {
      templateServiceLayer: fakeService(TemplateService, {
        remove: failWith(new TemplateNotFoundError({ id: "tpl-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Template tpl-1 not found")
  },
  {
    name: "applyTemplate maps TemplateNotFoundError to 404",
    method: "POST",
    path: "/api/templates/tpl-1/apply",
    options: {
      templateServiceLayer: fakeService(TemplateService, {
        apply: failWith(new TemplateNotFoundError({ id: "tpl-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Template tpl-1 not found")
  }
]

const resultCases: Array<ErrorCase> = [
  {
    name: "listResultsByExam maps ExamNotFoundError to 403",
    path: "/api/exams/exam-1/results",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        listResultsByExam: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 403,
    expected: forbiddenBody("Exam exam-1 not owned")
  },
  {
    name: "gradeSession maps SessionNotFoundError to 404",
    method: "POST",
    path: "/api/sessions/ses-1/grade",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        gradeSession: failWith(new GradingSessionNotFoundError({ sessionId: "ses-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Session ses-1 not found")
  },
  {
    name: "gradeSession maps ExamNotFoundError to 403",
    method: "POST",
    path: "/api/sessions/ses-1/grade",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        gradeSession: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 403,
    expected: forbiddenBody("Exam exam-1 not owned")
  },
  {
    name: "gradeSession maps GradingSaveError to 500",
    method: "POST",
    path: "/api/sessions/ses-1/grade",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        gradeSession: failWith(new GradingSaveError({ cause: "No row returned" }))
      })
    },
    status: 500,
    expected: databaseBody("Grading save failed: No row returned")
  },
  {
    name: "listResults maps SessionNotFoundError to 404",
    path: "/api/sessions/ses-1/results",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        listResults: failWith(new GradingSessionNotFoundError({ sessionId: "ses-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Session ses-1 not found")
  },
  {
    name: "listResults maps ExamNotFoundError to 403",
    path: "/api/sessions/ses-1/results",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        listResults: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 403,
    expected: forbiddenBody("Exam exam-1 not owned")
  },
  {
    name: "getResult maps ResultNotFoundError to 404",
    path: "/api/results/res-1",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        getResult: failWith(new ResultNotFoundError({ resultId: "res-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Result res-1 not found")
  },
  {
    name: "getResult maps ExamNotFoundError to 403",
    path: "/api/results/res-1",
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        getResult: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 403,
    expected: forbiddenBody("Exam exam-1 not owned")
  },
  {
    name: "gradeResult maps ResultNotFoundError to 404",
    path: "/api/results/res-1/grade",
    body: GRADE_VALUE,
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        gradeResult: failWith(new ResultNotFoundError({ resultId: "res-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Result res-1 not found")
  },
  {
    name: "gradeResult maps ExamNotFoundError to 403",
    path: "/api/results/res-1/grade",
    body: GRADE_VALUE,
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        gradeResult: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 403,
    expected: forbiddenBody("Exam exam-1 not owned")
  },
  {
    name: "gradeResult maps GradingSaveError to 500",
    path: "/api/results/res-1/grade",
    body: GRADE_VALUE,
    options: {
      gradingServiceLayer: fakeService(GradingService, {
        gradeResult: failWith(new GradingSaveError({ cause: "No row returned" }))
      })
    },
    status: 500,
    expected: databaseBody("Grading save failed: No row returned")
  }
]

const teacherSessionCases: Array<ErrorCase> = [
  {
    name: "createSession maps ExamNotFoundError to 404",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        createSession: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Exam exam-1 not found")
  },
  {
    name: "createSession maps ExamNotFinalError to 400",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        createSession: failWith(new ExamNotFinalError({ examId: "exam-1" }))
      })
    },
    status: 400,
    expected: { error: "Exam exam-1 is not final", code: "EXAM_NOT_FINAL", _tag: "ApiExamNotFinal" }
  },
  {
    name: "createSession maps ClassNotFoundError to 404",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        createSession: failWith(new SessionClassNotFoundError({ classId: "cls-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "createSession maps SessionWindowInvalidError to 400",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        createSession: failWith(new SessionWindowInvalidError({ reason: "Jadwal tidak valid" }))
      })
    },
    status: 400,
    expected: badRequestBody("Jadwal tidak valid")
  },
  {
    name: "createSession maps SessionSaveError to 500",
    path: "/api/exams/exam-1/sessions",
    body: SESSION_INPUT,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        createSession: failWith(new SessionSaveError({ cause: "No row returned" }))
      })
    },
    status: 500,
    expected: databaseBody("Session save failed: No row returned")
  },
  {
    name: "listExamSessions maps ExamNotFoundError to 404",
    path: "/api/exams/exam-1/sessions",
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        listExamSessions: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Exam exam-1 not found")
  },
  {
    name: "getSessionMonitor maps TeacherSessionNotFoundError to 404",
    path: "/api/sessions/ses-1/monitor",
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        getSessionMonitor: failWith(new TeacherSessionNotFoundError({ sessionId: "ses-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Session ses-1 not found")
  },
  {
    name: "closeSession maps TeacherSessionNotFoundError to 404",
    method: "POST",
    path: "/api/sessions/ses-1/close",
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        closeSession: failWith(new TeacherSessionNotFoundError({ sessionId: "ses-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Session ses-1 not found")
  }
]

const publicSessionCases: Array<ErrorCase> = [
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
    name: "startSession maps SessionNotFoundError to 404",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        startSession: failWith(new SessionNotFoundError({ code: "ABC123" }))
      })
    },
    status: 404,
    expected: notFoundBody("Session ABC123 not found")
  },
  {
    name: "startSession maps SessionStudentNotFoundError to 404",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        startSession: failWith(new SessionStudentNotFoundError({ token: "tok" }))
      })
    },
    status: 404,
    expected: notFoundBody("Enrollment not found")
  },
  {
    name: "startSession maps SessionNotOpenError to 403",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        startSession: failWith(new SessionNotOpenError({ code: "ABC123" }))
      })
    },
    status: 403,
    expected: unavailableBody("Sesi ujian belum dibuka", "SESSION_NOT_OPEN")
  },
  {
    name: "startSession maps SessionClosedError to 403",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        startSession: failWith(new SessionClosedError({ code: "ABC123" }))
      })
    },
    status: 403,
    expected: unavailableBody("Sesi ujian sudah ditutup", "SESSION_CLOSED")
  },
  {
    name: "startSession maps SessionSaveError to 400",
    path: "/api/sessions/ABC123/start",
    body: { studentName: "Siti" },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        startSession: failWith(new SessionSaveError({ cause: "No row returned" }))
      })
    },
    status: 400,
    expected: badRequestBody("Enroll failed: No row returned")
  },
  {
    name: "saveSessionAnswers maps SessionNotFoundError to 404",
    method: "PUT",
    path: "/api/sessions/ABC123/answers",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        saveAnswers: failWith(new SessionNotFoundError({ code: "ABC123" }))
      })
    },
    status: 404,
    expected: notFoundBody("Session ABC123 not found")
  },
  {
    name: "saveSessionAnswers maps SessionStudentNotFoundError to 404",
    method: "PUT",
    path: "/api/sessions/ABC123/answers",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        saveAnswers: failWith(new SessionStudentNotFoundError({ token: "tok" }))
      })
    },
    status: 404,
    expected: notFoundBody("Enrollment not found")
  },
  {
    name: "saveSessionAnswers maps SessionAlreadySubmittedError to 409",
    method: "PUT",
    path: "/api/sessions/ABC123/answers",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        saveAnswers: failWith(new SessionAlreadySubmittedError({ token: "tok" }))
      })
    },
    status: 409,
    expected: conflictBody("Session already submitted")
  },
  {
    name: "saveSessionAnswers maps SessionClosedError to 403",
    method: "PUT",
    path: "/api/sessions/ABC123/answers",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        saveAnswers: failWith(new SessionClosedError({ code: "ABC123" }))
      })
    },
    status: 403,
    expected: unavailableBody("Sesi ujian sudah ditutup", "SESSION_CLOSED")
  },
  {
    name: "submitSession maps SessionNotFoundError to 404",
    method: "POST",
    path: "/api/sessions/ABC123/submit",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        submitSession: failWith(new SessionNotFoundError({ code: "ABC123" }))
      })
    },
    status: 404,
    expected: notFoundBody("Session ABC123 not found")
  },
  {
    name: "submitSession maps SessionStudentNotFoundError to 404",
    method: "POST",
    path: "/api/sessions/ABC123/submit",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        submitSession: failWith(new SessionStudentNotFoundError({ token: "tok" }))
      })
    },
    status: 404,
    expected: notFoundBody("Enrollment not found")
  },
  {
    name: "submitSession maps SessionAlreadySubmittedError to 409",
    method: "POST",
    path: "/api/sessions/ABC123/submit",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        submitSession: failWith(new SessionAlreadySubmittedError({ token: "tok" }))
      })
    },
    status: 409,
    expected: conflictBody("Session already submitted")
  },
  {
    name: "submitSession maps SessionClosedError to 403",
    method: "POST",
    path: "/api/sessions/ABC123/submit",
    body: { token: "tok", answers: ANSWERS },
    public: true,
    options: {
      sessionServiceLayer: fakeService(SessionService, {
        submitSession: failWith(new SessionClosedError({ code: "ABC123" }))
      })
    },
    status: 403,
    expected: unavailableBody("Sesi ujian sudah ditutup", "SESSION_CLOSED")
  }
]

const analyticsCases: Array<ErrorCase> = [
  {
    name: "getExamAnalytics maps ExamNotFoundError to 404",
    path: "/api/analytics/exams/exam-1",
    options: {
      analyticsServiceLayer: fakeService(AnalyticsService, {
        getExamAnalytics: failWith(new ExamNotFoundError({ examId: "exam-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Exam exam-1 not found")
  },
  {
    name: "getExamAnalytics maps ExamForbiddenError to 403",
    path: "/api/analytics/exams/exam-1",
    options: {
      analyticsServiceLayer: fakeService(AnalyticsService, {
        getExamAnalytics: failWith(new ExamForbiddenError({ examId: "exam-1" }))
      })
    },
    status: 403,
    expected: forbiddenBody("Exam exam-1 not owned")
  },
  {
    name: "getClassAnalytics maps ClassNotFoundError to 404",
    path: "/api/analytics/classes/cls-1",
    options: {
      analyticsServiceLayer: fakeService(AnalyticsService, {
        getClassAnalytics: failWith(new AnalyticsClassNotFoundError({ classId: "cls-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Class cls-1 not found")
  },
  {
    name: "getClassAnalytics maps ClassForbiddenError to 403",
    path: "/api/analytics/classes/cls-1",
    options: {
      analyticsServiceLayer: fakeService(AnalyticsService, {
        getClassAnalytics: failWith(new ClassForbiddenError({ classId: "cls-1" }))
      })
    },
    status: 403,
    expected: forbiddenBody("Class cls-1 not owned")
  }
]

const bankCases: Array<ErrorCase> = [
  {
    name: "updateBankSheet maps BankNotFoundError to 404",
    method: "PATCH",
    path: "/api/bank/sheets/bank-1",
    body: { isPublic: true },
    options: {
      bankServiceLayer: fakeService(BankService, {
        updateSheet: failWith(new BankNotFoundError({ id: "bank-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Bank sheet bank-1 not found")
  },
  {
    name: "getBankSheet maps BankNotFoundError to 404",
    path: "/api/bank/sheets/bank-1",
    options: {
      bankServiceLayer: fakeService(BankService, {
        getSheet: failWith(new BankNotFoundError({ id: "bank-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Bank sheet bank-1 not found")
  },
  {
    name: "useBankSheet maps BankBuildError to 422",
    path: "/api/bank/use-sheet",
    body: { sourceExamId: "exam-1" },
    options: {
      bankServiceLayer: fakeService(BankService, {
        useSheet: failWith(new BankBuildError({ code: "TOO_FEW", message: "Materi kurang" }))
      })
    },
    status: 422,
    expected: validationBody("Materi kurang")
  },
  {
    name: "getPublicBankSheet maps BankNotFoundError to 404",
    public: true,
    path: "/api/bank/sheets/public/bank-1",
    options: {
      bankServiceLayer: fakeService(BankService, {
        getPublicSheet: failWith(new BankNotFoundError({ id: "bank-1" }))
      })
    },
    status: 404,
    expected: notFoundBody("Bank sheet bank-1 not found")
  }
]

const adminCases: Array<ErrorCase> = [
  {
    name: "adminDeleteUser maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/users/guru-2/delete",
    body: { confirm: "guru@test" },
    options: adminOptions({ deleteUser: failWith(new AdminTargetNotFound({ targetType: "user", id: "guru-2" })) }),
    status: 404,
    expected: notFoundBody("user guru-2 not found")
  },
  {
    name: "adminDeleteUser maps AdminConfirmationMismatch to 422",
    admin: true,
    path: "/api/admin/users/guru-2/delete",
    body: { confirm: "salah" },
    options: adminOptions({
      deleteUser: failWith(new AdminConfirmationMismatch({ expected: "guru@test" }))
    }),
    status: 422,
    expected: validationNoDetailsBody("Konfirmasi tidak cocok: ketik guru@test")
  },
  {
    name: "adminDeleteUser maps AdminSelfProtection to 409",
    admin: true,
    path: "/api/admin/users/guru-2/delete",
    body: { confirm: "guru@test" },
    options: adminOptions({
      deleteUser: failWith(new AdminSelfProtection({ reason: "Tidak bisa menghapus diri sendiri" }))
    }),
    status: 409,
    expected: conflictBody("Tidak bisa menghapus diri sendiri")
  },
  {
    name: "adminGetExam maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/exams/exam-1",
    options: adminOptions({ getExam: failWith(new AdminTargetNotFound({ targetType: "exam", id: "exam-1" })) }),
    status: 404,
    expected: notFoundBody("exam exam-1 not found")
  },
  {
    name: "adminSetExamVisibility maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/exams/exam-1/visibility",
    body: { isPublic: true },
    options: adminOptions({
      setExamVisibility: failWith(new AdminTargetNotFound({ targetType: "exam", id: "exam-1" }))
    }),
    status: 404,
    expected: notFoundBody("exam exam-1 not found")
  },
  {
    name: "adminDeleteExam maps AdminConfirmationMismatch to 422",
    admin: true,
    path: "/api/admin/exams/exam-1/delete",
    body: { confirm: "salah" },
    options: adminOptions({ deleteExam: failWith(new AdminConfirmationMismatch({ expected: "Judul" })) }),
    status: 422,
    expected: validationNoDetailsBody("Konfirmasi tidak cocok: ketik Judul")
  },
  {
    name: "adminDeleteClass maps AdminConfirmationMismatch to 422",
    admin: true,
    path: "/api/admin/classes/cls-1/delete",
    body: { confirm: "salah" },
    options: adminOptions({ deleteClass: failWith(new AdminConfirmationMismatch({ expected: "Kelas 5A" })) }),
    status: 422,
    expected: validationNoDetailsBody("Konfirmasi tidak cocok: ketik Kelas 5A")
  },
  {
    name: "adminCloseSession maps AdminTargetNotFound to 404",
    admin: true,
    method: "POST",
    path: "/api/admin/sessions/ses-1/close",
    options: adminOptions({ closeSession: failWith(new AdminTargetNotFound({ targetType: "session", id: "ses-1" })) }),
    status: 404,
    expected: notFoundBody("session ses-1 not found")
  },
  {
    name: "adminListSubmissions maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/sessions/ses-1/submissions",
    options: adminOptions({
      listSubmissions: failWith(new AdminTargetNotFound({ targetType: "session", id: "ses-1" }))
    }),
    status: 404,
    expected: notFoundBody("session ses-1 not found")
  },
  {
    name: "adminUpdateUser maps AdminStaleEdit to 409",
    admin: true,
    path: "/api/admin/users/guru-2/update",
    body: { expectedUpdatedAt: VERSION, name: "Guru Dua", school: null, schoolAddress: null },
    options: adminOptions({}, {
      updateTeacher: failWith(new AdminStaleEdit({ targetType: "user", id: "guru-2" }))
    }),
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
    options: adminOptions({}, { updateExam: failWith(new AdminEditLocked({ lock: "attempts" })) }),
    status: 409,
    expected: conflictBody("Sudah ada jawaban siswa, jadi perubahan ini ditolak agar nilai tetap sah.")
  },
  {
    name: "adminUpdateQuestion maps AdminInvalidInput to 422",
    admin: true,
    path: "/api/admin/questions/q-1/update",
    body: { expectedUpdatedAt: VERSION, changes: { text: "Baru?" } },
    options: adminOptions({}, {
      updateQuestion: failWith(new AdminInvalidInput({ message: "Soal tidak valid" }))
    }),
    status: 422,
    expected: validationNoDetailsBody("Soal tidak valid")
  },
  {
    name: "adminUpdateClass maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/classes/cls-1/update",
    body: { expectedUpdatedAt: VERSION, name: "5B", grade: 5 },
    options: adminOptions({}, {
      updateClass: failWith(new AdminTargetNotFound({ targetType: "class", id: "cls-1" }))
    }),
    status: 404,
    expected: notFoundBody("class cls-1 not found")
  },
  {
    name: "adminAddStudent maps AdminStaleEdit to 409",
    admin: true,
    path: "/api/admin/classes/cls-1/students",
    body: STUDENT_INPUT,
    options: adminOptions({}, {
      addStudent: failWith(new AdminStaleEdit({ targetType: "class", id: "cls-1" }))
    }),
    status: 409,
    expected: conflictBody("Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi.")
  },
  {
    name: "adminUpdateStudent maps AdminStaleEdit to 409",
    admin: true,
    path: "/api/admin/classes/cls-1/students/stu-1/update",
    body: STUDENT_INPUT,
    options: adminOptions({}, {
      updateStudent: failWith(new AdminStaleEdit({ targetType: "student", id: "stu-1" }))
    }),
    status: 409,
    expected: conflictBody("Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi.")
  },
  {
    name: "adminRemoveStudent maps AdminConfirmationMismatch to 422",
    admin: true,
    path: "/api/admin/classes/cls-1/students/stu-1/delete",
    body: { expectedUpdatedAt: VERSION, confirm: "salah" },
    options: adminOptions({}, {
      removeStudent: failWith(new AdminConfirmationMismatch({ expected: "Budi" }))
    }),
    status: 422,
    expected: validationNoDetailsBody("Konfirmasi tidak cocok: ketik Budi")
  },
  {
    name: "adminUpdateTemplate maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/templates/tpl-1/update",
    body: { expectedUpdatedAt: VERSION, name: "Template UAS", description: null },
    options: adminOptions({}, {
      updateTemplate: failWith(new AdminTargetNotFound({ targetType: "template", id: "tpl-1" }))
    }),
    status: 404,
    expected: notFoundBody("template tpl-1 not found")
  },
  {
    name: "adminDeleteTemplate maps AdminConfirmationMismatch to 422",
    admin: true,
    path: "/api/admin/templates/tpl-1/delete",
    body: { expectedUpdatedAt: VERSION, confirm: "salah" },
    options: adminOptions({}, {
      deleteTemplate: failWith(new AdminConfirmationMismatch({ expected: "Template UAS" }))
    }),
    status: 422,
    expected: validationNoDetailsBody("Konfirmasi tidak cocok: ketik Template UAS")
  },
  {
    name: "adminDeleteMaterial maps AdminTargetNotFound to 404",
    admin: true,
    path: "/api/admin/materials/pdf-1/delete",
    body: { confirm: "materi.pdf" },
    options: adminOptions({}, {
      deleteMaterial: failWith(new AdminTargetNotFound({ targetType: "material", id: "pdf-1" }))
    }),
    status: 404,
    expected: notFoundBody("material pdf-1 not found")
  },
  {
    name: "adminRescheduleSession maps AdminInvalidInput to 422",
    admin: true,
    path: "/api/admin/sessions/ses-1/reschedule",
    body: RESCHEDULE_INPUT,
    options: adminOptions({}, {
      rescheduleSession: failWith(new AdminInvalidInput({ message: "Jadwal tidak valid" }))
    }),
    status: 422,
    expected: validationNoDetailsBody("Jadwal tidak valid")
  },
  {
    name: "adminRescheduleSession maps AdminEditLocked active_session to 409",
    admin: true,
    path: "/api/admin/sessions/ses-1/reschedule",
    body: RESCHEDULE_INPUT,
    options: adminOptions({}, {
      rescheduleSession: failWith(new AdminEditLocked({ lock: "active_session" }))
    }),
    status: 409,
    expected: conflictBody("Sesi ujian sedang aktif atau terjadwal, jadi perubahan ini ditolak.")
  },
  {
    name: "adminCorrectGrade maps AdminStaleEdit to 409",
    admin: true,
    path: "/api/admin/results/res-1/correct",
    body: { expectedUpdatedAt: VERSION, score: 80, reason: "Kunci jawaban salah" },
    options: adminOptions({}, {
      correctGrade: failWith(new AdminStaleEdit({ targetType: "result", id: "res-1" }))
    }),
    status: 409,
    expected: conflictBody("Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi.")
  }
]

describe("API handler error mapping contract", () => {
  it.each([
    ...classesCases,
    ...templateCases,
    ...resultCases,
    ...teacherSessionCases,
    ...publicSessionCases,
    ...analyticsCases,
    ...bankCases,
    ...adminCases
  ])("$name", expectCase)
})
