import { brandExamId, ClassIdSchema, type TemplateConfig } from "@teacher-exam/shared"
import { Either, Schema } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { analyticsApi } from "../api/analytics"
import { bankApi } from "../api/bank"
import { classesApi } from "../api/classes"
import { curriculumApi } from "../api/curriculum"
import { examsApi } from "../api/exams"
import { pdfUploadsApi } from "../api/pdf-uploads"
import { resultsApi } from "../api/results"
import { sessionsApi } from "../api/sessions"
import { templatesApi } from "../api/templates"

const mockFetch = vi.fn()

beforeEach(() => {
  globalThis.fetch = mockFetch
  mockFetch.mockReset()
})

function makeResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  })
}

const bankSheet = {
  id: "exam_1",
  userId: "user_1",
  title: "Latihan Pecahan",
  subject: "matematika",
  subjectLabel: null,
  grade: 6,
  difficulty: "sedang",
  topics: ["Pecahan"],
  examType: "latihan",
  status: "final",
  isPublic: false,
  questionCount: 5,
  bankedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z"
}

const publicBankSheet = {
  id: "exam_1",
  title: "Latihan Pecahan",
  subject: "matematika",
  subjectLabel: null,
  grade: 6,
  difficulty: "sedang",
  topics: ["Pecahan"],
  examType: "latihan",
  status: "final",
  isPublic: true,
  questionCount: 5,
  authorName: "Guru",
  bankedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z"
}

const student = {
  id: "student_1",
  classId: "class_1",
  name: "Ani",
  identifier: null,
  createdAt: "2026-01-01T00:00:00.000Z"
}

const classEntity = {
  id: "class_1",
  userId: "user_1",
  name: "6A",
  schoolName: "SD 1",
  academicYear: "2025/2026",
  semester: null,
  defaultExamType: "latihan",
  defaultExamDate: null,
  defaultDurationMinutes: null,
  defaultInstructions: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
}

const classWithStudents = { ...classEntity, students: [student] }

const sessionResult = {
  id: "result_1",
  sessionId: "session_1",
  sessionStudentId: "ss_1",
  studentName: "Ani",
  examId: "exam_1",
  score: 80,
  correctCount: 4,
  totalCount: 5,
  gradedStatus: "auto",
  answers: [{ questionId: "q1", number: 1, type: "mcq_single", isCorrect: true }],
  gradedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
}

const sessionResults = {
  sessionId: "session_1",
  examId: "exam_1",
  examTitle: "Matematika",
  results: [sessionResult],
  stats: {
    participantCount: 1,
    averageScore: 80,
    highestScore: 80,
    lowestScore: 80,
    passingCount: 1,
    passingThreshold: 75
  }
}

const examSession = {
  id: "session_1",
  examId: "exam_1",
  classId: "class_1",
  sessionCode: "SYN001",
  opensAt: "2026-01-01T00:00:00.000Z",
  closesAt: "2026-01-01T01:00:00.000Z",
  durationMinutes: null,
  status: "scheduled",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
}

const teacherSessionSummary = {
  ...examSession,
  effectiveStatus: "scheduled",
  className: "6A",
  joinedCount: 0,
  submittedCount: 0,
  gradedCount: 0
}

const templateConfig: TemplateConfig = {
  subject: "matematika",
  grade: 6,
  difficulty: "sedang",
  topics: ["Pecahan"],
  reviewMode: "fast"
}

const examTemplate = {
  id: "tpl_1",
  userId: "user_1",
  name: "Template",
  description: null,
  config: templateConfig,
  usageCount: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
}

type ContractCase = {
  readonly name: string
  readonly run: () => Promise<Either.Either<unknown, unknown>>
  readonly url: string
  readonly init?: { readonly method: string; readonly body?: string }
  readonly payload: unknown
}

const contractCases: ReadonlyArray<ContractCase> = [
  {
    name: "analytics.getByExam",
    run: () => analyticsApi.getByExam("exam_1"),
    url: "/api/analytics/exams/exam_1",
    payload: {
      examId: "exam_1",
      examTitle: "Matematika",
      sessionCount: 1,
      participantCount: 2,
      averageScore: 80,
      completionRate: 100,
      scoreDistribution: [{ range: "0-100", count: 2 }],
      perQuestion: [
        { questionId: "q1", number: 1, type: "mcq_single", correctRate: 50, answeredCount: 2 }
      ]
    }
  },
  {
    name: "analytics.getByClass",
    run: () => analyticsApi.getByClass("class_1"),
    url: "/api/analytics/classes/class_1",
    payload: {
      classId: "class_1",
      className: "6A",
      examCount: 1,
      participantCount: 2,
      averageScore: 80
    }
  },
  {
    name: "bank.browseSheets",
    run: () => bankApi.browseSheets({ subject: "matematika", grade: 6, page: 2 }),
    url: "/api/bank/sheets?subject=matematika&grade=6&page=2",
    payload: { data: [bankSheet], total: 1, page: 2, limit: 20 }
  },
  {
    name: "bank.browsePublicSheets",
    run: () => bankApi.browsePublicSheets({ search: "pecahan" }),
    url: "/api/bank/sheets/public?search=pecahan",
    payload: { data: [publicBankSheet], total: 1, page: 1, limit: 20 }
  },
  {
    name: "bank.useSheet",
    run: () => bankApi.useSheet({ sourceExamId: brandExamId("exam_1") }),
    url: "/api/bank/use-sheet",
    init: { method: "POST", body: JSON.stringify({ sourceExamId: "exam_1" }) },
    payload: { examId: "exam_2" }
  },
  {
    name: "bank.getSheet",
    run: () => bankApi.getSheet("exam_1"),
    url: "/api/bank/sheets/exam_1",
    payload: bankSheet
  },
  {
    name: "bank.updateSheet",
    run: () => bankApi.updateSheet("exam_1", { isPublic: true }),
    url: "/api/bank/sheets/exam_1",
    init: { method: "PATCH", body: JSON.stringify({ isPublic: true }) },
    payload: bankSheet
  },
  {
    name: "classes.list",
    run: () => classesApi.list(),
    url: "/api/classes",
    payload: [classEntity]
  },
  {
    name: "classes.list withStudents",
    run: () => classesApi.list(true),
    url: "/api/classes?withStudents=true",
    payload: [classWithStudents]
  },
  {
    name: "classes.create",
    run: () =>
      classesApi.create({
        name: "6A",
        schoolName: "SD 1",
        academicYear: "2025/2026",
        defaultExamType: "latihan"
      }),
    url: "/api/classes",
    init: {
      method: "POST",
      body: JSON.stringify({
        name: "6A",
        schoolName: "SD 1",
        academicYear: "2025/2026",
        defaultExamType: "latihan"
      })
    },
    payload: classEntity
  },
  {
    name: "classes.update",
    run: () =>
      classesApi.update("class_1", {
        name: "6A",
        schoolName: "SD 1",
        academicYear: "2025/2026",
        defaultExamType: "latihan"
      }),
    url: "/api/classes/class_1",
    init: {
      method: "PATCH",
      body: JSON.stringify({
        name: "6A",
        schoolName: "SD 1",
        academicYear: "2025/2026",
        defaultExamType: "latihan"
      })
    },
    payload: classEntity
  },
  {
    name: "classes.students.list",
    run: () => classesApi.students.list("class_1"),
    url: "/api/classes/class_1/students",
    payload: [student]
  },
  {
    name: "classes.students.bulkCreate",
    run: () => classesApi.students.bulkCreate("class_1", { students: [{ name: "Ani" }] }),
    url: "/api/classes/class_1/students",
    init: { method: "POST", body: JSON.stringify({ students: [{ name: "Ani" }] }) },
    payload: [student]
  },
  {
    name: "curriculum.babTopics",
    run: () => curriculumApi.babTopics("matematika", 6),
    url: "/api/curriculum/bab-topics?subject=matematika&grade=6",
    payload: [{ bab: 1, title: "Pecahan", label: "Bab 1" }]
  },
  {
    name: "curriculum.tips",
    run: () => curriculumApi.tips({ subject: "matematika", grade: 6 }),
    url: "/api/curriculum/tips?subject=matematika&grade=6",
    payload: {
      subject: "matematika",
      grade: 6,
      phase: "C",
      subjectLabel: "Matematika",
      title: "Tips",
      intro: "Intro",
      elements: [{ label: "Kunci", description: "Deskripsi" }],
      footer: "Footer",
      source: "corpus"
    }
  },
  {
    name: "exams.pollGenerateStream",
    run: () => examsApi.pollGenerateStream("exam_1"),
    url: "/api/exams/exam_1/generate-stream",
    payload: { status: "queued", questionsCount: 0, targetCount: 5, questions: [], done: false }
  },
  {
    name: "pdfUploads.list",
    run: () => pdfUploadsApi.list(),
    url: "/api/pdf-uploads",
    payload: {
      items: [
        {
          id: "pdf_1",
          status: "ready",
          filename: "materi.pdf",
          fileSize: 100,
          createdAt: "2026-01-01T00:00:00.000Z"
        }
      ]
    }
  },
  {
    name: "results.gradeSession",
    run: () => resultsApi.gradeSession("session_1"),
    url: "/api/sessions/session_1/grade",
    init: { method: "POST" },
    payload: { gradedCount: 3 }
  },
  {
    name: "results.listByExam",
    run: () => resultsApi.listByExam("exam_1"),
    url: "/api/exams/exam_1/results",
    payload: sessionResults
  },
  {
    name: "results.list",
    run: () => resultsApi.list("session_1"),
    url: "/api/sessions/session_1/results",
    payload: sessionResults
  },
  {
    name: "results.get",
    run: () => resultsApi.get("result_1"),
    url: "/api/results/result_1",
    payload: sessionResult
  },
  {
    name: "sessions.create",
    run: () =>
      sessionsApi.create("exam_1", {
        classId: Schema.decodeSync(ClassIdSchema)("class_1"),
        opensAt: "2026-01-01T00:00:00.000Z",
        closesAt: "2026-01-01T01:00:00.000Z"
      }),
    url: "/api/exams/exam_1/sessions",
    init: {
      method: "POST",
      body: JSON.stringify({
        classId: "class_1",
        opensAt: "2026-01-01T00:00:00.000Z",
        closesAt: "2026-01-01T01:00:00.000Z"
      })
    },
    payload: examSession
  },
  {
    name: "sessions.listByExam",
    run: () => sessionsApi.listByExam("exam_1"),
    url: "/api/exams/exam_1/sessions",
    payload: [teacherSessionSummary]
  },
  {
    name: "sessions.monitor",
    run: () => sessionsApi.monitor("session_1"),
    url: "/api/sessions/session_1/monitor",
    payload: { session: teacherSessionSummary, totalQuestions: 5, students: [] }
  },
  {
    name: "sessions.close",
    run: () => sessionsApi.close("session_1"),
    url: "/api/sessions/session_1/close",
    init: { method: "POST" },
    payload: teacherSessionSummary
  },
  {
    name: "sessions.public.get",
    run: () => sessionsApi.public.get("SYN001"),
    url: "/api/sessions/SYN001",
    payload: {
      sessionCode: "SYN001",
      title: "Matematika",
      subject: "Matematika",
      grade: 6,
      durationMinutes: null,
      opensAt: "2026-01-01T00:00:00.000Z",
      closesAt: "2026-01-01T01:00:00.000Z",
      status: "open",
      questions: []
    }
  },
  {
    name: "sessions.public.start",
    run: () => sessionsApi.public.start("SYN001", { studentName: "Ani" }),
    url: "/api/sessions/SYN001/start",
    init: { method: "POST", body: JSON.stringify({ studentName: "Ani" }) },
    payload: {
      id: "ss_1",
      sessionId: "session_1",
      studentId: null,
      studentName: "Ani",
      identifier: null,
      token: "tok",
      joinedAt: "2026-01-01T00:00:00.000Z",
      submittedAt: null,
      deadlineAt: "2026-01-01T01:00:00.000Z",
      serverNow: "2026-01-01T00:00:00.000Z",
      answers: {}
    }
  },
  {
    name: "sessions.public.saveAnswers",
    run: () => sessionsApi.public.saveAnswers("SYN001", { token: "tok", answers: {} }),
    url: "/api/sessions/SYN001/answers",
    init: { method: "PUT", body: JSON.stringify({ token: "tok", answers: {} }) },
    payload: { ok: true, savedAt: "2026-01-01T00:00:00.000Z" }
  },
  {
    name: "sessions.public.submit",
    run: () => sessionsApi.public.submit("SYN001", { token: "tok", answers: {} }),
    url: "/api/sessions/SYN001/submit",
    init: { method: "POST", body: JSON.stringify({ token: "tok", answers: {} }) },
    payload: { ok: true }
  },
  {
    name: "templates.list",
    run: () => templatesApi.list(),
    url: "/api/templates",
    payload: [examTemplate]
  },
  {
    name: "templates.create",
    run: () => templatesApi.create({ name: "Template", config: templateConfig }),
    url: "/api/templates",
    init: { method: "POST", body: JSON.stringify({ name: "Template", config: templateConfig }) },
    payload: examTemplate
  },
  {
    name: "templates.update",
    run: () => templatesApi.update("tpl_1", { name: "Baru" }),
    url: "/api/templates/tpl_1",
    init: { method: "PATCH", body: JSON.stringify({ name: "Baru" }) },
    payload: examTemplate
  },
  {
    name: "templates.apply",
    run: () => templatesApi.apply("tpl_1"),
    url: "/api/templates/tpl_1/apply",
    init: { method: "POST" },
    payload: { ...templateConfig, templateId: "tpl_1" }
  }
]

describe.each(contractCases)("$name", ({ init, payload, run, url }) => {
  it("sends the expected request and decodes the response", async () => {
    mockFetch.mockResolvedValueOnce(makeResponse(payload))

    const result = await run()

    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right).toEqual(payload)
    }
    expect(mockFetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ credentials: "include", ...init })
    )
  })
})

describe("pdfUploadsApi.create", () => {
  it("POSTs the file as FormData without a JSON content type and decodes the response", async () => {
    const file = new File(["hello"], "materi.pdf", { type: "application/pdf" })
    const payload = {
      id: "pdf_1",
      status: "uploaded",
      filename: "materi.pdf",
      createdAt: "2026-01-01T00:00:00.000Z"
    }
    mockFetch.mockResolvedValueOnce(makeResponse(payload))

    const result = await pdfUploadsApi.create(file)

    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right).toEqual(payload)
    }
    const init = mockFetch.mock.calls[0]?.[1] as RequestInit | undefined
    expect(init?.method).toBe("POST")
    expect(init?.body).toBeInstanceOf(FormData)
    expect((init?.body as FormData).get("file")).toBe(file)
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBeUndefined()
    expect(mockFetch).toHaveBeenCalledWith("/api/pdf-uploads", expect.objectContaining({ credentials: "include" }))
  })
})

describe("refactored decode failure", () => {
  it("returns DecodeClientError when the response does not match the schema", async () => {
    mockFetch.mockResolvedValueOnce(makeResponse({ invalid: "shape" }))

    const result = await bankApi.getSheet("exam_1")

    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) {
      expect(result.left._tag).toBe("DecodeClientError")
      expect(result.left.message).toBe("Invalid response from server")
    }
  })
})
