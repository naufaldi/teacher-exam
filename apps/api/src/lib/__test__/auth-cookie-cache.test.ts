import { db } from "@teacher-exam/db"
import { expect, it } from "vitest"
import { initAuth } from "../auth"

it("caches a session in the cookie for five minutes at most", async () => {
  const { authCookies } = await initAuth(db as never).$context
  const maxAge = authCookies.sessionData.attributes.maxAge
  expect(maxAge).toBeGreaterThan(0)
  expect(maxAge).toBeLessThanOrEqual(300)
})
