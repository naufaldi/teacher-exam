import type { Question } from "@teacher-exam/shared"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { makeMcqSingle } from "../../../test/fixtures/exam.js"
import { ReviewReasonNotice } from "../review-reason-notice.js"

const flagged: Question = { ...makeMcqSingle(2), validationStatus: "needs_review", validationReason: "Di luar bab." }

function renderNotice(question: Question) {
  const onFix = vi.fn()
  render(<ReviewReasonNotice question={question} disabled={false} onFix={onFix} />)
  return onFix
}

describe("ReviewReasonNotice", () => {
  it.each(["needs_review", "invalid"] as const)("shows the %s reason inline", (validationStatus) => {
    renderNotice({ ...flagged, validationStatus })
    expect(screen.getByTestId("review-reason-2")).toHaveTextContent("Di luar bab.")
  })

  it.each<Partial<Question>>([
    { validationStatus: "valid" },
    { validationStatus: null },
    { generationFailed: true }
  ])("renders nothing for %o", (patch) => {
    renderNotice({ ...flagged, ...patch } as Question)
    expect(screen.queryByTestId("review-reason-2")).not.toBeInTheDocument()
  })

  it("passes the reason truncated to 1000 characters", async () => {
    const onFix = renderNotice({ ...flagged, validationReason: "x".repeat(1200) })
    await userEvent.click(screen.getByRole("button", { name: "Ganti dengan perbaikan ini" }))
    expect(onFix).toHaveBeenCalledWith("x".repeat(1000))
  })

  it("adds quality findings missing from the reason", () => {
    renderNotice({
      ...flagged,
      qualityFindings: [
        { code: "topic_coverage", message: "Di luar bab." },
        { code: "near_duplicate", message: "Mirip soal 1." }
      ]
    })
    expect(screen.getByTestId("review-reason-2").textContent).toContain("Di luar bab. Mirip soal 1.")
  })

  it("falls back to a generic reason", () => {
    renderNotice({ ...flagged, validationReason: null })
    expect(screen.getByTestId("review-reason-2")).toHaveTextContent("Soal ini perlu ditinjau ulang.")
  })
})
