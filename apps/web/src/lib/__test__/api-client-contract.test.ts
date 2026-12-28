import { Either } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { bankApi } from "../api/bank"
import { classesApi } from "../api/classes"
import { pdfUploadsApi } from "../api/pdf-uploads"
import { sessionsApi } from "../api/sessions"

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

describe("refactored API client boundaries", () => {
  it("bank.browseSheets builds query params and decodes the paginated response", async () => {
    const payload = { data: [bankSheet], total: 1, page: 2, limit: 20 }
    mockFetch.mockResolvedValueOnce(makeResponse(payload))

    const result = await bankApi.browseSheets({ subject: "matematika", grade: 6, page: 2 })

    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) expect(result.right).toEqual(payload)
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/bank/sheets?subject=matematika&grade=6&page=2",
      expect.objectContaining({ credentials: "include" })
    )
  })

  it("classes.list(true) requests students and decodes the class-with-students union", async () => {
    const payload = [
      {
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
        updatedAt: "2026-01-01T00:00:00.000Z",
        students: [
          {
            id: "student_1",
            classId: "class_1",
            name: "Ani",
            identifier: null,
            createdAt: "2026-01-01T00:00:00.000Z"
          }
        ]
      }
    ]
    mockFetch.mockResolvedValueOnce(makeResponse(payload))

    const result = await classesApi.list(true)

    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) expect(result.right).toEqual(payload)
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/classes?withStudents=true",
      expect.objectContaining({ credentials: "include" })
    )
  })

  it("sessions.public.saveAnswers PUTs the JSON body and decodes the response", async () => {
    const payload = { ok: true, savedAt: "2026-01-01T00:00:00.000Z" }
    mockFetch.mockResolvedValueOnce(makeResponse(payload))

    const result = await sessionsApi.public.saveAnswers("SYN001", { token: "tok", answers: {} })

    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) expect(result.right).toEqual(payload)
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/sessions/SYN001/answers",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ token: "tok", answers: {} }),
        credentials: "include"
      })
    )
  })

  it("pdfUploads.create POSTs FormData without a JSON content type and decodes the response", async () => {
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
    if (Either.isRight(result)) expect(result.right).toEqual(payload)
    const init = mockFetch.mock.calls[0]?.[1] as RequestInit | undefined
    expect(init?.method).toBe("POST")
    expect(init?.body).toBeInstanceOf(FormData)
    expect((init?.body as FormData).get("file")).toBe(file)
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBeUndefined()
    expect(mockFetch).toHaveBeenCalledWith("/api/pdf-uploads", expect.objectContaining({ credentials: "include" }))
  })

  it("returns DecodeClientError when a refactored method receives a malformed payload", async () => {
    mockFetch.mockResolvedValueOnce(makeResponse({ invalid: "shape" }))

    const result = await bankApi.getSheet("exam_1")

    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) {
      expect(result.left._tag).toBe("DecodeClientError")
      expect(result.left.message).toBe("Invalid response from server")
    }
  })
})
