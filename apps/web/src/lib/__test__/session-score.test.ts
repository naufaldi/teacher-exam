import type { SessionMonitorStudent } from "@teacher-exam/shared"
import { describe, expect, test } from "vitest"
import { monitorScoreLabel } from "../session-score.js"

function student(overrides: Partial<SessionMonitorStudent>): SessionMonitorStudent {
  return {
    id: "ss-1",
    studentName: "Budi",
    identifier: null,
    state: "expired",
    answeredCount: 0,
    joinedAt: "2026-12-27T01:00:00.000Z",
    deadlineAt: "2026-12-27T01:30:00.000Z",
    submittedAt: null,
    score: null,
    ...overrides
  } as SessionMonitorStudent
}

describe("monitorScoreLabel", () => {
  test("shows an earned zero as 0", () => {
    expect(monitorScoreLabel(student({ state: "submitted", answeredCount: 1, score: 0 }))).toBe("0")
  })

  test("marks a student whose time ran out without a saved answer as having no answers, not 0", () => {
    expect(monitorScoreLabel(student({ state: "expired", answeredCount: 0, score: null }))).toBe("Tanpa jawaban")
  })

  test("shows a dash while answers are still waiting to be graded", () => {
    expect(monitorScoreLabel(student({ state: "in_progress", answeredCount: 0 }))).toBe("–")
    expect(monitorScoreLabel(student({ state: "submitted", answeredCount: 2 }))).toBe("–")
    expect(monitorScoreLabel(student({ state: "expired", answeredCount: 2 }))).toBe("–")
  })
})
