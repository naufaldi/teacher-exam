import { describe, expect, it, vi } from "vitest"
import { makeSessionCode } from "../../api/services/session-service"

describe("makeSessionCode", () => {
  it("returns a 6-character uppercase base36 code without Math.random", () => {
    const randomSpy = vi.spyOn(Math, "random")
    const code = makeSessionCode()
    expect(code).toMatch(/^[0-9A-Z]{6}$/)
    expect(randomSpy).not.toHaveBeenCalled()
    randomSpy.mockRestore()
  })
})
