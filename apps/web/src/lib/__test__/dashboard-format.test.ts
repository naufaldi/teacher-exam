import { describe, expect, it } from "vitest"
import { formatDate } from "../dashboard-format.js"

describe("dashboard-format", () => {
  it("formatDate renders a long Indonesian date", () => {
    expect(formatDate("2026-07-05T12:00:00")).toBe("5 Juli 2026")
  })
})
