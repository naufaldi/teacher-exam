import type { Question } from "@teacher-exam/shared"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { makeMcqMulti, makeMcqSingle } from "../../../test/fixtures/exam.js"
import { TolakRegenerateDialog } from "../tolak-regenerate-dialog"

describe("TolakRegenerateDialog", () => {
  const user = userEvent.setup()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("renders heading with the question number", () => {
    render(
      <TolakRegenerateDialog
        open
        questionNumber={3}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    )
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()
    expect(screen.getByText(/soal #3/i)).toBeInTheDocument()
  })

  it("places default focus on the [Ganti] action button", () => {
    render(
      <TolakRegenerateDialog
        open
        questionNumber={1}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    )
    const gantiButton = screen.getByRole("button", { name: /^ganti$/i })
    expect(document.activeElement).toBe(gantiButton)
  })

  it("calls onConfirm with an empty input when submitted with no hint", async () => {
    const onConfirm = vi.fn()
    render(
      <TolakRegenerateDialog
        open
        questionNumber={1}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    )
    await user.click(screen.getByRole("button", { name: /^ganti$/i }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledWith({})
  })

  it("calls onConfirm with the trimmed hint when provided", async () => {
    const onConfirm = vi.fn()
    render(
      <TolakRegenerateDialog
        open
        questionNumber={1}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    )
    const textarea = screen.getByPlaceholderText(/petunjuk untuk ai/i)
    await user.type(textarea, "  terlalu sulit  ")
    await user.click(screen.getByRole("button", { name: /^ganti$/i }))
    expect(onConfirm).toHaveBeenCalledWith({ hint: "terlalu sulit" })
  })

  it("calls onClose without onConfirm when [Batal] is clicked", async () => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(
      <TolakRegenerateDialog
        open
        questionNumber={1}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    )
    await user.click(screen.getByRole("button", { name: /^batal$/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it("pre-fills the textarea with initialInput (retry path)", () => {
    render(
      <TolakRegenerateDialog
        open
        questionNumber={2}
        initialInput={{ hint: "terlalu sulit, ganti topik" }}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    )
    const textarea = screen.getByPlaceholderText(/petunjuk untuk ai/i) as HTMLTextAreaElement
    expect(textarea.value).toBe("terlalu sulit, ganti topik")
  })

  it("treats whitespace-only hint as an empty input", async () => {
    const onConfirm = vi.fn()
    render(
      <TolakRegenerateDialog
        open
        questionNumber={1}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    )
    const textarea = screen.getByPlaceholderText(/petunjuk untuk ai/i)
    await user.type(textarea, "    ")
    await user.click(screen.getByRole("button", { name: /^ganti$/i }))
    expect(onConfirm).toHaveBeenCalledWith({})
  })
})

describe("TolakRegenerateDialog — guided replacement", () => {
  function renderDialog(question: Question, initialInput = {}) {
    const onConfirm = vi.fn()
    render(
      <TolakRegenerateDialog
        open
        questionNumber={question.number}
        question={question}
        initialInput={initialInput}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    )
    return { onConfirm, user: userEvent.setup() }
  }

  it("uses neutral wording and stays scrollable on small screens", () => {
    renderDialog(makeMcqSingle(3))
    expect(screen.getByRole("heading", { name: "Ganti soal #3?" })).toBeInTheDocument()
    expect(screen.getByTestId("regenerate-dialog")).toHaveClass("overflow-y-auto")
    expect(screen.getByTestId("regenerate-hint")).toHaveAttribute("maxlength", "1000")
  })

  it.each([
    ["Lebih mudah", "easier"],
    ["Lebih sulit", "harder"],
    ["Bahasa lebih sederhana", "simpler"],
    ["Konteks lain", "new_context"],
    ["Kunci salah", "wrong_key"]
  ])("sends the %s direction", async (label, direction) => {
    const { onConfirm, user } = renderDialog(makeMcqSingle(1))
    await user.click(screen.getByRole("button", { name: label }))
    expect(screen.getByTestId(`regenerate-direction-${direction}`)).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByTestId("regenerate-confirm"))
    expect(onConfirm).toHaveBeenCalledWith({ direction })
  })

  it("clears a direction when tapped again", async () => {
    const { onConfirm, user } = renderDialog(makeMcqSingle(1))
    await user.click(screen.getByTestId("regenerate-direction-easier"))
    await user.click(screen.getByTestId("regenerate-direction-easier"))
    await user.click(screen.getByTestId("regenerate-confirm"))
    expect(onConfirm).toHaveBeenCalledWith({})
  })

  it("defaults to the original type and sends only a changed type", async () => {
    const { onConfirm, user } = renderDialog(makeMcqMulti(1))
    const select = screen.getByLabelText("Jenis soal")
    expect(select).toHaveValue("mcq_multi")
    await user.selectOptions(select, "true_false")
    await user.click(screen.getByTestId("regenerate-confirm"))
    expect(onConfirm).toHaveBeenCalledWith({ type: "true_false" })
  })

  it("restores a previous input for retries", async () => {
    const input = { hint: "fokus", type: "true_false", direction: "harder" }
    const { onConfirm, user } = renderDialog(makeMcqSingle(1), input)
    await user.click(screen.getByTestId("regenerate-confirm"))
    expect(onConfirm).toHaveBeenCalledWith(input)
  })

  it("uses intendedType and hides relative directions for failed placeholders", () => {
    renderDialog({ ...makeMcqSingle(1), generationFailed: true, intendedType: "true_false" })
    expect(screen.getByTestId("regenerate-type")).toHaveValue("true_false")
    expect(screen.queryByTestId(/^regenerate-direction-/)).not.toBeInTheDocument()
  })

  it("warns that a figure will be removed and can be restored", () => {
    renderDialog({ ...makeMcqSingle(1), figure: { type: "circle", radius: 7, label: "r = 7 cm" } })
    expect(screen.getByTestId("regenerate-image-warning")).toHaveTextContent(/dihapus/)
    expect(screen.getByTestId("regenerate-image-warning")).toHaveTextContent("Kembalikan soal sebelumnya")
  })

  it("warns for an image", () => {
    renderDialog({ ...makeMcqSingle(1), image: { source: "svg", svg: "<svg/>" } })
    expect(screen.getByTestId("regenerate-image-warning")).toBeInTheDocument()
  })

  it("shows no warning without a figure or image", () => {
    renderDialog({ ...makeMcqSingle(1), figure: null, image: null })
    expect(screen.queryByTestId("regenerate-image-warning")).not.toBeInTheDocument()
  })
})
