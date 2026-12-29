import type * as TanStackRouter from "@tanstack/react-router"
import {
  brandQuestionId,
  type ExamWithQuestions,
  ExamWithQuestionsSchema,
  type InvalidQuestion,
  type Question,
  type SessionResultsResponse
} from "@teacher-exam/shared"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Either, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { makeExamWithQuestions, makeMcqMulti, makeMcqSingle, makeTrueFalse } from "../../test/fixtures/exam.js"

import type * as ApiModule from "../../lib/api.js"
import { examsApi } from "../../lib/api/exams.js"
import { Route } from "../_auth.correction.$examId.js"

const { mockResults, mockRouteState } = vi.hoisted(() => ({
  mockRouteState: {
    loaderData: null as ExamWithQuestions | null,
    params: { examId: "exam-real" }
  },
  mockResults: vi.fn()
}))

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const orig = await importOriginal<typeof TanStackRouter>()
  return {
    ...orig,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      options: opts,
      useLoaderData: () => mockRouteState.loaderData,
      useParams: () => mockRouteState.params
    }),
    Link: ({
      children,
      className,
      to
    }: {
      children: React.ReactNode
      to: string
      className?: string
    }) => (
      <a href={to} className={className}>
        {children}
      </a>
    )
  }
})

vi.mock("../../lib/api.js", async (importOriginal) => {
  const orig = await importOriginal<typeof ApiModule>()
  return {
    ...orig,
    api: {
      ...orig.api,
      exams: { ...orig.api.exams, get: vi.fn() },
      results: {
        ...orig.api.results,
        listByExam: (...args: Array<unknown>) => mockResults(...args)
      }
    }
  }
})

vi.mock("../../lib/feature-flags.js", async (importOriginal) => {
  const orig = await importOriginal<{ DELIVERY_ENABLED: boolean }>()
  return { ...orig, DELIVERY_ENABLED: true }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function makeCorrectionExam() {
  return makeExamWithQuestions("exam-real", {
    questionCount: 20,
    overrides: {
      title: "Ulangan Harian Bahasa Indonesia",
      difficulty: "campuran",
      topics: ["Pemahaman Bacaan"],
      status: "final",
      schoolName: "SD Codex",
      academicYear: "2025/2026",
      examDate: "2026-04-25",
      durationMinutes: 60,
      instructions: "Pilih jawaban yang benar.",
      createdAt: "2026-04-25T00:00:00.000Z",
      updatedAt: "2026-04-25T00:00:00.000Z",
      questions: makeExamWithQuestions("exam-real", { questionCount: 20 }).questions.map((q, i) => ({
        ...q,
        text: `Soal ${i + 1}`,
        topic: "Pemahaman Bacaan",
        status: "accepted" as const
      }))
    }
  })
}

function renderCorrectionPage() {
  const CorrectionPage = Route.options.component as React.ComponentType
  return render(<CorrectionPage />)
}

describe("CorrectionPage", () => {
  it("renders the real exam answer key from loader data", async () => {
    mockRouteState.loaderData = makeCorrectionExam()
    mockResults.mockResolvedValue(
      Either.right(
        makeResultsResponse({
          results: [],
          stats: {
            participantCount: 0,
            averageScore: 0,
            highestScore: 0,
            lowestScore: 0,
            passingCount: 0,
            passingThreshold: 70
          }
        })
      )
    )

    renderCorrectionPage()

    await waitFor(() => expect(mockResults).toHaveBeenCalled())
    expect(screen.queryByText(/Memuat kunci jawaban/i)).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: /Koreksi Cepat/i })).toBeInTheDocument()
    expect(screen.getByText(/Ulangan Harian Bahasa Indonesia .* 20 soal/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Jawaban A untuk soal 1$/i })).toBeInTheDocument()
  })
})

function makeResultsResponse(overrides: Partial<SessionResultsResponse> = {}): SessionResultsResponse {
  const base = {
    sessionId: "ses-1",
    examId: "exam-real",
    examTitle: "Ulangan Harian Bahasa Indonesia",
    results: [
      {
        id: "res-1",
        sessionId: "ses-1",
        sessionStudentId: "ss-1",
        studentName: "Ani Wijaya",
        examId: "exam-real",
        score: 80,
        correctCount: 16,
        totalCount: 20,
        gradedStatus: "auto",
        answers: [],
        gradedAt: "2026-04-25T08:00:00.000Z",
        createdAt: "2026-04-25T07:00:00.000Z",
        updatedAt: "2026-04-25T08:00:00.000Z"
      }
    ],
    stats: {
      participantCount: 1,
      averageScore: 80,
      highestScore: 80,
      lowestScore: 80,
      passingCount: 1,
      passingThreshold: 70
    },
    ...overrides
  }
  return base as unknown as SessionResultsResponse
}

describe("CorrectionPage — real session results (DELIVERY_ENABLED)", () => {
  it("loads real graded results and shows them in the rekap panel", async () => {
    mockRouteState.loaderData = makeCorrectionExam()
    mockResults.mockResolvedValue(Either.right(makeResultsResponse()))

    renderCorrectionPage()

    await waitFor(() => expect(mockResults).toHaveBeenCalledWith("exam-real"))
    expect(await screen.findByText("Ani Wijaya")).toBeInTheDocument()
  })

  it("shows the class average from real results stats", async () => {
    mockRouteState.loaderData = makeCorrectionExam()
    mockResults.mockResolvedValue(Either.right(makeResultsResponse()))

    renderCorrectionPage()

    await waitFor(() => expect(mockResults).toHaveBeenCalled())
    expect(await screen.findByText(/Rata-rata:/i)).toBeInTheDocument()
    expect(screen.getByText(/Rata-rata:/i).textContent).toMatch(/80/)
  })
})

function makeCorrectionExamWithQuestions(
  questions: Array<Question>,
  invalidQuestions: Array<InvalidQuestion> = []
): ExamWithQuestions {
  return makeExamWithQuestions("exam-real", {
    questionCount: questions.length + invalidQuestions.length,
    overrides: {
      title: "Ulangan Harian Campuran",
      difficulty: "campuran",
      topics: ["Pemahaman Bacaan"],
      status: "final",
      schoolName: "SD Codex",
      academicYear: "2025/2026",
      examDate: "2026-04-25",
      durationMinutes: 60,
      instructions: "Pilih jawaban yang benar.",
      createdAt: "2026-04-25T00:00:00.000Z",
      updatedAt: "2026-04-25T00:00:00.000Z",
      questions,
      ...(invalidQuestions.length > 0 ? { invalidQuestions } : {})
    }
  })
}

function mockEmptyResults() {
  mockResults.mockResolvedValue(
    Either.right(
      makeResultsResponse({
        results: [],
        stats: {
          participantCount: 0,
          averageScore: 0,
          highestScore: 0,
          lowestScore: 0,
          passingCount: 0,
          passingThreshold: 70
        }
      })
    )
  )
}

function makeSingleQuestions(count: number, correct: "a" | "b" | "c" | "d" = "a"): Array<Question> {
  return Array.from({ length: count }, (_, i) => makeMcqSingle(i + 1, correct, { examId: "exam-real" }))
}

function rowForButton(name: RegExp): HTMLElement {
  const button = screen.getByRole("button", { name })
  const row = button.closest("tr")
  if (!row) throw new Error(`No row for button ${name}`)
  return row
}

function scoreLine(): string {
  const candidates = screen.getAllByText(/^Nilai:/).map((el) => el.textContent ?? "")
  return candidates.find((text) => /\/\s*100/.test(text)) ?? ""
}

function correctLine(): string {
  const candidates = screen.getAllByText(/^Benar:/).map((el) => el.textContent ?? "")
  return candidates.find((text) => /\/\s*\d+/.test(text)) ?? ""
}

describe("CorrectionPage — scoring for varied exam sheets", () => {
  it("scores 16 correct answers out of 25 as 64 and records 64 in rekap", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions(makeSingleQuestions(25))
    mockEmptyResults()
    const user = userEvent.setup()

    renderCorrectionPage()

    for (let i = 1; i <= 16; i++) {
      await user.click(screen.getByRole("button", { name: new RegExp(`^Jawaban A untuk soal ${i}$`, "i") }))
    }

    expect(correctLine()).toMatch(/Benar:\s*16\s*\/\s*25/)
    expect(screen.getByRole("progressbar", { name: "Persentase jawaban benar" })).toHaveAttribute("aria-valuenow", "64")
    expect(scoreLine()).toMatch(/Nilai:\s*64\s*\/\s*100/)

    await user.click(screen.getByRole("button", { name: /Murid Berikutnya/i }))
    const rekapRow = screen.getByText("Murid 1").closest("tr")
    expect(rekapRow).not.toBeNull()
    expect(within(rekapRow as HTMLElement).getByText("64")).toBeInTheDocument()
  })

  it("keeps 20-item results at 80 for 16 correct answers", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions(makeSingleQuestions(20))
    mockEmptyResults()
    const user = userEvent.setup()

    renderCorrectionPage()

    for (let i = 1; i <= 16; i++) {
      await user.click(screen.getByRole("button", { name: new RegExp(`^Jawaban A untuk soal ${i}$`, "i") }))
    }

    expect(scoreLine()).toMatch(/Nilai:\s*80\s*\/\s*100/)
  })

  it("grades multi-select as an exact set and shows the full stored key", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions([
      makeMcqSingle(1, "b", { examId: "exam-real" }),
      makeMcqMulti(2, ["a", "c"], { examId: "exam-real" }),
      makeTrueFalse(3, [true, false, true], { examId: "exam-real" })
    ])
    mockEmptyResults()
    const user = userEvent.setup()

    renderCorrectionPage()

    await user.click(screen.getByRole("button", { name: /^Jawaban A untuk soal 2$/i }))
    const multiRow = rowForButton(/^Jawaban A untuk soal 2$/i)
    expect(within(multiRow).getByText(/kunci:\s*A,\s*C/i)).toBeInTheDocument()
    expect(within(multiRow).queryByText(/^✓|Benar$/)).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /^Jawaban C untuk soal 2$/i }))
    expect(within(multiRow).getByText(/Benar/)).toBeInTheDocument()
  })

  it("grades true/false per statement against the stored key", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions([
      makeMcqSingle(1, "b", { examId: "exam-real" }),
      makeMcqMulti(2, ["a", "c"], { examId: "exam-real" }),
      makeTrueFalse(3, [true, false, true], { examId: "exam-real" })
    ])
    mockEmptyResults()
    const user = userEvent.setup()

    renderCorrectionPage()

    await user.click(screen.getByRole("button", { name: /Pernyataan 1 Benar untuk soal 3/i }))
    await user.click(screen.getByRole("button", { name: /Pernyataan 2 Salah untuk soal 3/i }))
    await user.click(screen.getByRole("button", { name: /Pernyataan 3 Benar untuk soal 3/i }))
    const trueFalseRow = rowForButton(/Pernyataan 1 Benar untuk soal 3/i)
    expect(within(trueFalseRow).getByText(/Benar/)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /Pernyataan 2 Benar untuk soal 3/i }))
    expect(within(trueFalseRow).getByText(/kunci:\s*B,\s*S,\s*B/i)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /^Jawaban B untuk soal 1$/i }))
    await user.click(screen.getByRole("button", { name: /^Jawaban A untuk soal 2$/i }))
    await user.click(screen.getByRole("button", { name: /^Jawaban C untuk soal 2$/i }))
    expect(scoreLine()).toMatch(/Nilai:\s*67\s*\/\s*100/)
  })

  it("flags an invalid legacy key instead of falling back to A", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions(
      [
        makeMcqSingle(1, "a", { examId: "exam-real" }),
        makeMcqSingle(2, "b", { examId: "exam-real" })
      ],
      [
        {
          id: brandQuestionId("q-invalid-3"),
          number: 3,
          reason: "Kunci pilihan ganda kompleks tidak valid"
        }
      ]
    )
    mockEmptyResults()
    const user = userEvent.setup()

    renderCorrectionPage()

    expect(screen.getByRole("alert")).toHaveTextContent(/Kunci jawaban tidak valid untuk soal 3/i)
    const invalidRow = screen.getByText("3.").closest("tr")
    expect(invalidRow).not.toBeNull()
    expect(within(invalidRow as HTMLElement).getByText(/Tidak dinilai/i)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /^Jawaban A untuk soal 1$/i }))
    expect(correctLine()).toMatch(/Benar:\s*1\s*\/\s*2/)
    expect(scoreLine()).toMatch(/Nilai:\s*50\s*\/\s*100/)
  })

  it("decodes invalidQuestions through the real exam response schema and loader, then flags and excludes them", async () => {
    const exam = makeCorrectionExamWithQuestions(
      [
        makeMcqSingle(1, "a", { examId: "exam-real" }),
        makeMcqSingle(2, "b", { examId: "exam-real" })
      ],
      [
        {
          id: brandQuestionId("q-invalid-3"),
          number: 3,
          reason: "Kunci pilihan ganda kompleks tidak valid"
        }
      ]
    )
    const wire = JSON.parse(JSON.stringify(Schema.encodeSync(ExamWithQuestionsSchema)(exam)))
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(wire)
    })
    vi.stubGlobal("fetch", fetchMock)

    const decoded = await examsApi.getForCorrection("exam-real")
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/exams/exam-real?includeInvalid=true",
      expect.objectContaining({ credentials: "include" })
    )
    expect(Either.isRight(decoded)).toBe(true)
    if (Either.isLeft(decoded)) throw new Error("exam response failed to decode")
    mockRouteState.loaderData = decoded.right
    mockEmptyResults()
    const user = userEvent.setup()

    renderCorrectionPage()

    expect(screen.getByRole("alert")).toHaveTextContent(/Kunci jawaban tidak valid untuk soal 3/i)
    const invalidRow = screen.getByText("3.").closest("tr")
    expect(invalidRow).not.toBeNull()
    expect(within(invalidRow as HTMLElement).getByText(/Tidak dinilai/i)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /^Jawaban A untuk soal 1$/i }))
    expect(correctLine()).toMatch(/Benar:\s*1\s*\/\s*2/)
    expect(scoreLine()).toMatch(/Nilai:\s*50\s*\/\s*100/)

    await user.click(screen.getByRole("button", { name: /Murid Berikutnya/i }))
    const rekapRow = screen.getByText("Murid 1").closest("tr")
    expect(rekapRow).not.toBeNull()
    expect(within(rekapRow as HTMLElement).getByText("50")).toBeInTheDocument()
  })

  it("toggles multi-select letters with keyboard shortcuts", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions([
      makeMcqMulti(1, ["a", "c"], { examId: "exam-real" })
    ])
    mockEmptyResults()

    renderCorrectionPage()
    await waitFor(() => expect(mockResults).toHaveBeenCalled())

    fireEvent.keyDown(document, { key: "a" })
    fireEvent.keyDown(document, { key: "c" })

    const row = rowForButton(/^Jawaban A untuk soal 1$/i)
    expect(within(row).getByText(/Benar/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Jawaban A untuk soal 1$/i })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: /^Jawaban C untuk soal 1$/i })).toHaveAttribute("aria-pressed", "true")
  })

  it("ignores A/B/C/D keyboard shortcuts on true/false questions", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions([
      makeTrueFalse(1, [true, false, true], { examId: "exam-real" })
    ])
    mockEmptyResults()

    renderCorrectionPage()
    await waitFor(() => expect(mockResults).toHaveBeenCalled())

    fireEvent.keyDown(document, { key: "a" })

    const row = rowForButton(/Pernyataan 1 Benar untuk soal 1/i)
    expect(within(row).queryByText(/Benar|Salah/)).not.toBeInTheDocument()
  })

  it("keeps keyboard shortcuts on the multi-select row last clicked", async () => {
    mockRouteState.loaderData = makeCorrectionExamWithQuestions([
      makeMcqMulti(1, ["a", "c"], { examId: "exam-real" }),
      makeMcqMulti(2, ["b", "d"], { examId: "exam-real" })
    ])
    mockEmptyResults()
    const user = userEvent.setup()

    renderCorrectionPage()
    await waitFor(() => expect(mockResults).toHaveBeenCalled())

    await user.click(screen.getByRole("button", { name: /^Jawaban B untuk soal 2$/i }))
    fireEvent.keyDown(document, { key: "d" })

    const row = rowForButton(/^Jawaban B untuk soal 2$/i)
    expect(within(row).getByText(/Benar/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Jawaban A untuk soal 1$/i })).toHaveAttribute("aria-pressed", "false")
  })
})
