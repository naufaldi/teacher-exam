import { brandQuestionId, type InvalidQuestion, type Question } from "@teacher-exam/shared"
import { fireEvent, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { button, renderRoute } from "../../__test__/render-route.js"
import { makeExamWithQuestions, makeMcqMulti, makeMcqSingle, makeTrueFalse } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.correction.$examId.js"

const ids = { sessionId: "ses-1", examId: "exam-real" }
const at = "2026-04-25T08:00:00.000Z"
const results = (rows: Array<unknown>, score = 0) => ({
  ...ids,
  examTitle: "Ulangan",
  results: rows,
  stats: {
    participantCount: rows.length,
    averageScore: score,
    highestScore: score,
    lowestScore: score,
    passingCount: rows.length,
    passingThreshold: 70
  }
})
const singles = (count: number) => Array.from({ length: count }, (_, i) => makeMcqSingle(i + 1))

async function open(questions: Array<Question>, invalidQuestions: Array<InvalidQuestion> = [], online = results([])) {
  const exam = makeExamWithQuestions("exam-real", {
    overrides: { title: "Ulangan Harian", status: "final", questions, invalidQuestions }
  })
  const view = await renderRoute(Route, "/correction/exam-real", {
    "GET /api/exams/exam-real": exam,
    "GET /api/exams/exam-real/results": online
  }, { path: "/correction/$examId" })
  await screen.findByRole("heading", { name: /Koreksi Cepat/i })
  return view
}

const answer = (letter: string, n: number) => screen.getByLabelText(`Jawaban ${letter} untuk soal ${n}`)
const statement = (s: number, value: string, n: number) =>
  screen.getByLabelText(`Pernyataan ${s} ${value} untuk soal ${n}`)
const row = (el: HTMLElement) => within(el.closest("tr")!)
const press = (...els: Array<HTMLElement>) => els.forEach((el) => fireEvent.click(el))
const keys = (...list: Array<string>) => list.forEach((key) => fireEvent.keyDown(document, { key }))
const expectScore = (correct: number, total: number, score: number) => {
  expect(screen.getAllByText(/^Benar:/)[0]).toHaveTextContent(`Benar: ${correct} / ${total}`)
  expect(screen.getAllByText(/^Nilai:/)[0]).toHaveTextContent(`Nilai: ${score} / 100`)
}

describe("CorrectionPage", () => {
  it("shows the loaded answer key and graded online results", async () => {
    const result = {
      ...ids,
      id: "res-1",
      sessionStudentId: "ss-1",
      studentName: "Ani Wijaya",
      score: 80,
      correctCount: 16,
      totalCount: 20,
      gradedStatus: "auto",
      answers: [],
      gradedAt: at,
      createdAt: at,
      updatedAt: at
    }
    await open(singles(20), [], results([result], 80))
    expect(screen.getByText(/Ulangan Harian .* 20 soal/i)).toBeInTheDocument()
    expect(answer("A", 1)).toBeInTheDocument()
    await screen.findByText("Ani Wijaya")
    expect(screen.getByText(/Rata-rata:/i)).toHaveTextContent(/80/)
  })

  it("scores 16 of 25 as 64, records it in the rekap and prints it", async () => {
    await open(singles(25))
    for (let i = 1; i <= 16; i++) press(answer("A", i))
    expectScore(16, 25, 64)
    expect(screen.getByRole("progressbar", { name: "Persentase jawaban benar" })).toHaveAttribute("aria-valuenow", "64")
    press(button(/Murid Berikutnya/i))
    expect(row(screen.getByText("Murid 1")).getByText("64")).toBeInTheDocument()

    const modes: Array<string | undefined> = []
    vi.spyOn(window, "print").mockImplementation(() => void modes.push(document.body.dataset["printMode"]))
    press(button(/Cetak Hasil Murid/), button(/Cetak Rekap Kelas/))
    expect(modes).toEqual(["student", "rekap"])
  })

  it("grades multi-select as an exact set and true/false per statement", async () => {
    await open([makeMcqSingle(1, "b"), makeMcqMulti(2, ["a", "c"]), makeTrueFalse(3, [true, false, true])])
    const multi = row(answer("A", 2))
    press(answer("A", 2))
    expect(multi.getByText(/kunci:\s*A,\s*C/i)).toBeInTheDocument()
    expect(multi.queryByText(/^✓|Benar$/)).toBeNull()
    press(answer("C", 2))
    expect(multi.getByText(/Benar/)).toBeInTheDocument()

    const trueFalse = row(statement(1, "Benar", 3))
    press(statement(1, "Benar", 3), statement(2, "Salah", 3), statement(3, "Benar", 3))
    expect(trueFalse.getByText(/Benar/)).toBeInTheDocument()
    press(statement(2, "Benar", 3), answer("B", 1))
    expect(trueFalse.getByText(/kunci:\s*B,\s*S,\s*B/i)).toBeInTheDocument()
    expectScore(2, 3, 67)
  })

  it("loads invalid legacy keys through the API and excludes them from scoring", async () => {
    const invalid = { id: brandQuestionId("q-invalid-3"), number: 3, reason: "Kunci tidak valid" }
    const { calls } = await open([makeMcqSingle(1, "a"), makeMcqSingle(2, "b")], [invalid])
    expect(calls[0]?.query.get("includeInvalid")).toBe("true")
    expect(screen.getByRole("alert")).toHaveTextContent(/Kunci jawaban tidak valid untuk soal 3/i)
    expect(row(screen.getByText("3.")).getByText(/Tidak dinilai/i)).toBeInTheDocument()
    press(answer("A", 1))
    expectScore(1, 2, 50)
    press(button(/Murid Berikutnya/i))
    expect(row(screen.getByText("Murid 1")).getByText("50")).toBeInTheDocument()
  })

  it("applies keyboard shortcuts to the active row and ignores them on true/false", async () => {
    await open([makeTrueFalse(1), makeMcqMulti(2, ["a", "c"]), makeMcqMulti(3, ["b", "d"]), makeMcqSingle(4, "c")])
    keys("a")
    expect(row(statement(1, "Benar", 1)).queryByText(/Benar|Salah/)).toBeNull()
    keys("Enter", "a", "c")
    expect(answer("A", 2)).toHaveAttribute("aria-pressed", "true")
    expect(answer("C", 2)).toHaveAttribute("aria-pressed", "true")
    press(answer("B", 3))
    keys("d")
    expect(row(answer("B", 3)).getByText(/Benar/)).toBeInTheDocument()
    expect(answer("D", 2)).toHaveAttribute("aria-pressed", "false")
    keys("ArrowDown", "c")
    expectScore(3, 4, 75)
  })
})
