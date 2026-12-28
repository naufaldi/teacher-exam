import type { Question } from "@teacher-exam/shared"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { QuestionEditDialog } from "../question-edit-dialog"

const NOW = "2024-01-01T00:00:00.000Z"

function makeMcqQuestion(
  text: string,
  options: { a: string; b: string; c: string; d: string } = {
    a: "Option A",
    b: "Option B",
    c: "Option C",
    d: "Option D"
  }
): Question {
  return {
    _tag: "mcq_single" as const,
    id: "q-1",
    examId: "exam-1",
    number: 1,
    text,
    options,
    correct: "a" as const,
    topic: null,
    difficulty: null,
    status: "pending" as const,
    validationStatus: null,
    validationReason: null,
    createdAt: NOW
  } as Question
}

describe("QuestionEditDialog — math preview", () => {
  it("shows teacher preview without dollar signs for LaTeX stem", () => {
    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("Hasil dari $5.678 + 3.421$ adalah ....")}
        subject="matematika"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    )

    const preview = screen.getByTestId("edit-question-preview")
    expect(preview.textContent).not.toContain("$")
    expect(preview.querySelector(".katex")).not.toBeNull()
  })

  it("shows broken-math warning and insert bar for Matematika with imes", () => {
    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("Hasil dari $124 imes 36$ adalah ....")}
        subject="matematika"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    )

    expect(screen.getByTestId("broken-math-warning")).toBeInTheDocument()
    expect(screen.getByTestId("math-insert-bar")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /panduan notasi matematika/i })).toHaveAttribute(
      "href",
      "/help/notasi-matematika"
    )
  })

  it("repairs imes on save for Matematika", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()

    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("Hasil dari $124 imes 36$ adalah ....")}
        subject="matematika"
        onClose={vi.fn()}
        onSave={onSave}
      />
    )

    await user.click(screen.getByRole("button", { name: /simpan perubahan/i }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Hasil dari $124 \\times 36$ adalah ...." })
    )
  })

  it("inserts times snippet at cursor when × button is clicked", async () => {
    const user = userEvent.setup()

    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("Hasil dari ")}
        subject="matematika"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    )

    const textarea = screen.getByLabelText(/teks soal/i)
    await user.click(textarea)
    await user.click(screen.getByRole("button", { name: /sisipkan kali/i }))

    expect(textarea).toHaveValue("Hasil dari  $\\times$ ")
  })

  it("shows teacher preview for each Matematika MCQ option without dollar signs", () => {
    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("Hasil dari $5.678 + 3.421$ adalah ....", {
          a: "$\\frac{5}{4}$",
          b: "$\\frac{5}{8}$",
          c: "$\\frac{15}{24}$",
          d: "$\\frac{30}{48}$"
        })}
        subject="matematika"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    )

    for (const letter of ["a", "b", "c", "d"] as const) {
      const preview = screen.getByTestId(`edit-option-preview-${letter}`)
      expect(preview.textContent).not.toContain("$")
      expect(preview.querySelector(".katex")).not.toBeNull()
    }
  })

  it("updates option preview when option input changes", async () => {
    const user = userEvent.setup()

    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("Soal pecahan", {
          a: "Plain text",
          b: "Option B",
          c: "Option C",
          d: "Option D"
        })}
        subject="matematika"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    )

    const previewA = screen.getByTestId("edit-option-preview-a")
    expect(previewA.textContent).toContain("Plain text")
    expect(previewA.querySelector(".katex")).toBeNull()

    const inputs = screen.getAllByRole("textbox")
    const optionAInput = inputs.find((el) => (el as HTMLInputElement).value === "Plain text")
    expect(optionAInput).toBeDefined()
    await user.clear(optionAInput!)
    await user.type(optionAInput!, "$\\frac{1}{2}$")

    expect(previewA.textContent).not.toContain("$")
    expect(previewA.querySelector(".katex")).not.toBeNull()
  })

  it("shows option preview for non-Matematika subjects", () => {
    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("What is 2 + 2?", {
          a: "Three",
          b: "Four",
          c: "Five",
          d: "Six"
        })}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    )

    const previewA = screen.getByTestId("edit-option-preview-a")
    expect(previewA.textContent).toContain("Three")
  })

  it("renders bare rac{3}{5} in Matematika option preview", () => {
    render(
      <QuestionEditDialog
        open
        question={makeMcqQuestion("Ibu membeli kue. $\\frac{2}{5}$ bagian dimakan pagi.", {
          a: "rac{1}{5}",
          b: "rac{2}{5}",
          c: "rac{3}{5}",
          d: "rac{4}{5}"
        })}
        subject="matematika"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    )

    for (const letter of ["a", "b", "c", "d"] as const) {
      const preview = screen.getByTestId(`edit-option-preview-${letter}`)
      expect(preview.textContent).not.toMatch(/(?<![\\f])rac\{/)
      expect(preview.querySelector(".katex")).not.toBeNull()
    }
  })
})
