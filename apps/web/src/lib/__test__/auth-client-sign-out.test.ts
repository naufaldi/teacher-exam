import { describe, expect, it, vi } from "vitest"
import { curriculumApi } from "../api/curriculum"
import { signOut } from "../auth-client"

vi.mock("better-auth/react", () => ({
  createAuthClient: () => ({ signOut: async () => ({ data: { success: true } }) })
}))

describe("signOut", () => {
  it("clears cached session data", async () => {
    const fetchMock = vi.fn(async () => new Response("[]"))
    vi.stubGlobal("fetch", fetchMock)
    await curriculumApi.catalog()
    await curriculumApi.catalog()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await signOut()
    await curriculumApi.catalog()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})
