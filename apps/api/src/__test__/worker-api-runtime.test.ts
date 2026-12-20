import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import worker from "../worker"

describe("Cloudflare worker API runtime", () => {
  test("does not stub non-health API routes with 501", () => {
    const source = readFileSync(join(process.cwd(), "src/worker.ts"), "utf8")
    expect(source).not.toContain("status: 501")
    expect(source).toContain("handleWorkerRequest")
  })

  test("exposes a scheduled handler for queued jobs", () => {
    expect(typeof worker.scheduled).toBe("function")
  })
})
