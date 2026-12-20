import { describe, expect, test } from "vitest"
import worker from "../worker"

describe("Cloudflare worker health", () => {
  test("returns ok after a D1 ping", async () => {
    const response = await worker.fetch(
      new Request("https://teacher-exam.example/api/health"),
      {
        DB: {
          prepare: () => ({
            first: async () => ({ "1": 1 })
          })
        }
      }
    )
    expect(response.status).toBe(200)
    const body = await response.json() as { status: string; service: string }
    expect(body.status).toBe("ok")
    expect(body.service).toBe("teacher-exam-api")
  })
})
