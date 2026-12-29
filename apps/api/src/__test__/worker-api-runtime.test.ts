import { describe, expect, test } from "vitest"
import { handleWorkerRequest } from "../worker-runtime"

describe("Cloudflare worker boot", () => {
  const fakeDb = {
    prepare: () => {
      const statement = {
        all: async () => ({ results: [] }),
        run: async () => ({}),
        raw: async () => [],
        first: async () => null
      }
      return { ...statement, bind: () => statement }
    }
  }

  test("boots again after a failed boot instead of serving the cached failure", async () => {
    const originalSecret = process.env["SESSION_SECRET"]
    try {
      await expect(
        handleWorkerRequest(new Request("https://teacher-exam.example/api/health/ai"), {
          DB: fakeDb,
          SESSION_SECRET: ""
        })
      ).rejects.toThrow()

      const response = await handleWorkerRequest(new Request("https://teacher-exam.example/api/health/ai"), {
        DB: fakeDb,
        SESSION_SECRET: "worker-boot-retry-session-secret-0123456789"
      })
      expect(response.status).toBe(200)
    } finally {
      if (originalSecret === undefined) delete process.env["SESSION_SECRET"]
      else process.env["SESSION_SECRET"] = originalSecret
    }
  })
})
