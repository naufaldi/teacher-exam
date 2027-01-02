import { readFileSync } from "node:fs"
import { expect, vi } from "vitest"

process.env["DATABASE_URL"] ??= "file:./.tmp-vitest.sqlite"
process.env["SESSION_SECRET"] ??= "vitest-session-secret-minimum-32-characters"
process.env["GOOGLE_CLIENT_ID"] ??= "vitest-google-client-id"
process.env["GOOGLE_CLIENT_SECRET"] ??= "vitest-google-client-secret"
process.env["APP_URL"] ??= "http://localhost:5173"
process.env["ANTHROPIC_API_KEY"] ??= "vitest-anthropic-key"
process.env["AI_PROVIDER"] ??= "anthropic"

vi.mock("@teacher-exam/db", async () => {
  const { testPath } = expect.getState()
  if (testPath && readFileSync(testPath, "utf8").includes("sqlite-test-app")) {
    return { ...(await import("@teacher-exam/db/schema")), db: {} }
  }
  const { createMockDbModule } = await import("./src/__test__/mock-db.js")
  return createMockDbModule()
})
