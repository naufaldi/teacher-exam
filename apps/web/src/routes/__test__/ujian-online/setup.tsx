import type * as TanStackRouter from "@tanstack/react-router"
import {
  type BankSheet,
  brandExamId,
  brandUserId,
  type ClassEntity,
  type ExamWithQuestions,
  type SessionMonitorResponse,
  type SessionMonitorStudent,
  type TeacherSessionSummary
} from "@teacher-exam/shared"
import { ToastProvider } from "@teacher-exam/ui"
import { render } from "@testing-library/react"
import { Either } from "effect"
import type { ComponentType, ReactNode } from "react"
import { beforeEach, vi } from "vitest"

import type * as ApiModule from "../../../lib/api.js"
import type * as FeatureFlagsModule from "../../../lib/feature-flags.js"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { Route } from "../../_auth.ujian-online.$examId.js"

const { apiMocks, routeFlags, routeState } = vi.hoisted(() => ({
  apiMocks: {
    bankGetSheet: vi.fn(),
    bankUpdateSheet: vi.fn(),
    classesList: vi.fn(),
    examsGet: vi.fn(),
    gradeSession: vi.fn(),
    sessionsClose: vi.fn(),
    sessionsCreate: vi.fn(),
    sessionsList: vi.fn(),
    sessionsMonitor: vi.fn()
  },
  routeFlags: { deliveryEnabled: true },
  routeState: { loaderData: undefined as ExamWithQuestions | undefined }
}))

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const orig = await importOriginal<typeof TanStackRouter>()
  return {
    ...orig,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      options: opts,
      useLoaderData: () => routeState.loaderData
    }),
    Link: ({
      children,
      className,
      params,
      search,
      to
    }: {
      children?: ReactNode
      className?: string
      params?: Record<string, string>
      search?: Record<string, string>
      to: string
    }) => {
      let href = to
      if (params !== undefined) {
        for (const [key, value] of Object.entries(params)) {
          href = href.replace(`$${key}`, value)
        }
      }
      const examId = search?.["examId"]
      if (examId !== undefined) href = `${href}?examId=${examId}`
      return (
        <a href={href} className={className}>
          {children}
        </a>
      )
    }
  }
})

vi.mock("../../../lib/api.js", async (importOriginal) => {
  const orig = await importOriginal<typeof ApiModule>()
  return {
    ...orig,
    api: {
      ...orig.api,
      bank: {
        ...orig.api.bank,
        getSheet: (...args: Array<unknown>) => apiMocks.bankGetSheet(...args),
        updateSheet: (...args: Array<unknown>) => apiMocks.bankUpdateSheet(...args)
      },
      classes: {
        ...orig.api.classes,
        list: (...args: Array<unknown>) => apiMocks.classesList(...args)
      },
      exams: {
        ...orig.api.exams,
        get: (...args: Array<unknown>) => apiMocks.examsGet(...args)
      },
      results: {
        ...orig.api.results,
        gradeSession: (...args: Array<unknown>) => apiMocks.gradeSession(...args)
      },
      sessions: {
        ...orig.api.sessions,
        close: (...args: Array<unknown>) => apiMocks.sessionsClose(...args),
        create: (...args: Array<unknown>) => apiMocks.sessionsCreate(...args),
        listByExam: (...args: Array<unknown>) => apiMocks.sessionsList(...args),
        monitor: (...args: Array<unknown>) => apiMocks.sessionsMonitor(...args)
      }
    }
  }
})

vi.mock("../../../lib/feature-flags.js", async (importOriginal) => {
  const orig = await importOriginal<typeof FeatureFlagsModule>()
  return {
    ...orig,
    get DELIVERY_ENABLED() {
      return routeFlags.deliveryEnabled
    }
  }
})

export const {
  bankGetSheet,
  bankUpdateSheet,
  classesList,
  examsGet,
  gradeSession,
  sessionsClose,
  sessionsCreate,
  sessionsList,
  sessionsMonitor
} = apiMocks
export { routeFlags }

export function makeFinalExam(overrides: Partial<ExamWithQuestions> = {}): ExamWithQuestions {
  return {
    ...makeExamWithQuestions("exam-online", {
      questionCount: 5,
      overrides: {
        subject: "bahasa_indonesia",
        grade: 5,
        status: "final",
        durationMinutes: 45,
        title: "Ulangan Harian Kelas 5"
      }
    }),
    ...overrides
  }
}

export function makeClass(overrides: Partial<ClassEntity> = {}): ClassEntity {
  return {
    id: "cls-1" as ClassEntity["id"],
    userId: "user-1" as ClassEntity["userId"],
    name: "Kelas 5A",
    grade: 5 as NonNullable<ClassEntity["grade"]>,
    subject: "bahasa_indonesia",
    schoolName: "SDN Melati",
    academicYear: "2025/2026",
    semester: "ganjil",
    defaultExamType: "formatif",
    defaultExamDate: "2026-12-30",
    defaultDurationMinutes: 45,
    defaultInstructions: "Pilih jawaban yang benar.",
    createdAt: "2026-12-27T00:00:00.000Z",
    updatedAt: "2026-12-27T00:00:00.000Z",
    ...overrides
  }
}

export function makeSession(overrides: Partial<TeacherSessionSummary> = {}): TeacherSessionSummary {
  return {
    id: "ses-1" as TeacherSessionSummary["id"],
    examId: brandExamId("exam-online"),
    classId: "cls-1" as TeacherSessionSummary["classId"],
    sessionCode: "ABC123",
    opensAt: "2026-12-30T01:00:00.000Z",
    closesAt: "2026-12-30T03:00:00.000Z",
    durationMinutes: 45,
    status: "scheduled",
    effectiveStatus: "scheduled",
    className: "Kelas 5A",
    joinedCount: 0,
    submittedCount: 0,
    gradedCount: 0,
    createdAt: "2026-12-27T00:00:00.000Z",
    updatedAt: "2026-12-27T00:00:00.000Z",
    ...overrides
  }
}

export function makeStudent(overrides: Partial<SessionMonitorStudent> = {}): SessionMonitorStudent {
  return {
    id: "ss-1" as SessionMonitorStudent["id"],
    studentName: "Ani",
    identifier: "01",
    joinedAt: "2026-12-30T01:05:00.000Z",
    submittedAt: null,
    deadlineAt: "2026-12-30T01:50:00.000Z",
    state: "in_progress",
    answeredCount: 0,
    score: null,
    ...overrides
  }
}

export function makeMonitorResponse(
  session: TeacherSessionSummary = makeSession(),
  students: ReadonlyArray<SessionMonitorStudent> = [],
  totalQuestions = 5
): SessionMonitorResponse {
  return { session, totalQuestions, students }
}

export function makeBankSheet(examId: string, isPublic: boolean): BankSheet {
  return {
    id: brandExamId(examId),
    userId: brandUserId("user-1"),
    title: "Ulangan Harian Kelas 5",
    subject: "bahasa_indonesia",
    subjectLabel: null,
    grade: 5,
    difficulty: "sedang",
    topics: ["Topik A"],
    examType: "formatif",
    status: "final",
    isPublic,
    questionCount: 5,
    bankedAt: "2026-12-28T00:00:00.000Z",
    createdAt: "2026-12-27T00:00:00.000Z"
  }
}

type RouteOptions = {
  component: ComponentType
  loader?: (ctx: { params: { examId: string } }) => Promise<unknown>
}

export function getOnlineExamLoader(): (ctx: { params: { examId: string } }) => Promise<unknown> {
  const loader = (Route as unknown as { options: RouteOptions }).options.loader
  if (!loader) throw new Error("online exam route has no loader")
  return loader
}

export function renderOnlineExam(exam: ExamWithQuestions = makeFinalExam()): ReturnType<typeof render> {
  routeState.loaderData = exam
  const Component = (Route as unknown as { options: RouteOptions }).options.component
  return render(
    <ToastProvider>
      <Component />
    </ToastProvider>
  )
}

export function stubClipboard(writeText: (value: string) => Promise<void>): void {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText }
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  routeFlags.deliveryEnabled = true
  routeState.loaderData = undefined
  Element.prototype.scrollIntoView = vi.fn()
  classesList.mockResolvedValue(Either.right([makeClass()]))
  sessionsList.mockResolvedValue(Either.right([]))
  bankGetSheet.mockResolvedValue(Either.right(makeBankSheet("exam-online", false)))
  sessionsMonitor.mockResolvedValue(Either.right(makeMonitorResponse()))
})
