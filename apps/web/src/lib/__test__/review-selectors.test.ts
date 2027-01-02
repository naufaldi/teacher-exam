import type { Question } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { makeMcqSingle } from "../../test/fixtures/exam.js"
import {
  countAccepted,
  countGenerationFailed,
  countQualityPending,
  countReviewFlagged,
  fastModeStatus,
  fastModeSummary,
  hasCurriculumValidation,
  selectVisibleQuestions
} from "../review-selectors.js"

function withValidation(number: number, status: Question["validationStatus"]): Question {
  return { ...makeMcqSingle(number), validationStatus: status }
}

describe("review-selectors", () => {
  it("hasCurriculumValidation is false when every verdict is null", () => {
    expect(hasCurriculumValidation([makeMcqSingle(1), makeMcqSingle(2)])).toBe(false)
  })

  it("hasCurriculumValidation is true once any question has a verdict", () => {
    expect(hasCurriculumValidation([makeMcqSingle(1), withValidation(2, "valid")])).toBe(true)
  })

  const flagged: Question = {
    ...withValidation(1, "needs_review"),
    status: "pending",
    qualityFindings: [{ code: "near_duplicate", message: "Mirip soal 2." }]
  }

  it("hasCurriculumValidation ignores verdicts that come from quality findings", () => {
    expect(hasCurriculumValidation([flagged, makeMcqSingle(2)])).toBe(false)
    expect(hasCurriculumValidation([flagged, withValidation(2, "valid")])).toBe(true)
  })

  it("fastModeStatus keeps only unaccepted flagged questions pending", () => {
    expect(fastModeStatus(flagged)).toBe("pending")
    expect(fastModeStatus({ ...flagged, status: "accepted" })).toBe("accepted")
    expect(fastModeStatus({ ...flagged, qualityFindings: [] })).toBe("accepted")
    expect(fastModeStatus({ ...makeMcqSingle(2), status: "pending" })).toBe("accepted")
  })

  it("countQualityPending counts flagged questions not yet accepted", () => {
    const other = { ...makeMcqSingle(2), status: "pending" as const }
    expect(countQualityPending([flagged, other], { "q-1": "pending", "q-2": "pending" })).toBe(1)
    expect(countQualityPending([flagged], { "q-1": "accepted" })).toBe(0)
  })

  it("fastModeSummary mentions flagged questions awaiting acceptance", () => {
    expect(fastModeSummary(20, 0)).toBe("20 soal auto-diterima")
    expect(fastModeSummary(20, 2)).toBe("18 dari 20 soal diterima · 2 menunggu persetujuan")
  })

  it("countReviewFlagged counts needs_review and invalid only", () => {
    const questions = [
      withValidation(1, "invalid"),
      withValidation(2, "valid"),
      withValidation(3, "needs_review")
    ]
    expect(countReviewFlagged(questions)).toBe(2)
  })

  it("selectVisibleQuestions returns all when filter is off", () => {
    const questions = [makeMcqSingle(1), withValidation(2, "invalid")]
    expect(selectVisibleQuestions(questions, false)).toHaveLength(2)
  })

  it("selectVisibleQuestions narrows to flagged when filter is on", () => {
    const questions = [makeMcqSingle(1), withValidation(2, "invalid"), withValidation(3, "valid")]
    expect(selectVisibleQuestions(questions, true)).toHaveLength(1)
  })

  it("countGenerationFailed counts placeholder questions", () => {
    const failed = { ...makeMcqSingle(1), generationFailed: true } as Question
    expect(countGenerationFailed([failed, makeMcqSingle(2)])).toBe(1)
  })

  it("countAccepted counts accepted statuses only", () => {
    expect(countAccepted({ a: "accepted", b: "pending", c: "accepted", d: "rejected" })).toBe(2)
  })
})
