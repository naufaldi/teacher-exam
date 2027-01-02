import { expect, test } from "vitest"
import { formatPointsPerQuestion } from "../points"

test.each([[20, "5"], [25, "4"], [50, "2"], [30, "100/30"], [40, "100/40"], [0, "0"]])(
  "splits 100 points over %i questions as %s",
  (total, expected) => expect(formatPointsPerQuestion(total)).toBe(expected)
)
