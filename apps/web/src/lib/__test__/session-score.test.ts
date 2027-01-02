import { expect, test } from "vitest"
import { makeMonitorStudent } from "../../test/fixtures/exam.js"
import { monitorScoreLabel } from "../session-score.js"

test.each(
  [
    ["submitted", 1, 0, "0"],
    ["expired", 0, null, "Tanpa jawaban"],
    ["in_progress", 0, null, "–"],
    ["submitted", 2, null, "–"],
    ["expired", 2, null, "–"]
  ] as const
)("%s with %i answers and score %s shows %s", (state, answeredCount, score, label) => {
  expect(monitorScoreLabel(makeMonitorStudent({ state, answeredCount, score }))).toBe(label)
})
