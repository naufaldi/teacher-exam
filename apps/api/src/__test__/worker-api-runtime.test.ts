import { Effect, Layer } from "effect"
import { expect, onTestFinished, test, vi } from "vitest"
import * as D1 from "../api/services/d1-db"
import { DbClient } from "../api/services/db"
import worker from "../worker"
import { handleWorkerRequest } from "../worker-runtime"
import { createTestApp } from "./sqlite-test-app"

test("retries a failed boot, routes PDF uploads and runs overlapping cron ticks past failed phases", async () => {
  const d1 = (await createTestApp({ driver: "d1" }).run(DbClient)).d1!
  const queries: Array<string> = []
  let failing = false
  const DB = {
    prepare(query: string) {
      queries.push(query)
      if (failing && /file_deletions|ingest_jobs/.test(query)) throw new Error("D1 unavailable")
      return d1.prepare(query)
    }
  }
  const env = { DB, SESSION_SECRET: "worker-boot-retry-session-secret-0123456789" }
  onTestFinished(() => void vi.unstubAllEnvs())
  vi.stubEnv("DATABASE_URL", process.env["DATABASE_URL"])
  vi.stubEnv("SESSION_SECRET", process.env["SESSION_SECRET"])
  const call = (path: string, method = "GET") =>
    handleWorkerRequest(new Request(`https://teacher-exam.example/api${path}`, { method }), env)

  await expect(handleWorkerRequest(new Request("https://x.test/api/health/ai"), { DB, SESSION_SECRET: "" }))
    .rejects.toThrow()
  expect((await call("/health/ai")).status).toBe(200)
  expect((await call("/pdf-uploads", "OPTIONS")).status).toBe(204)
  for (const [path, method] of [["/pdf-uploads", "GET"], ["/pdf-uploads", "POST"], ["/pdf-uploads/a", "GET"]]) {
    expect((await call(path!, method)).status).toBe(401)
  }
  expect((await call("/pdf-uploads/a", "DELETE")).status).toBe(401)
  expect((await call("/pdf-uploads/a", "PUT")).status).toBe(404)

  failing = true
  queries.length = 0
  const acquired: Array<unknown> = []
  const released: Array<unknown> = []
  const makeLayer = D1.D1DbLayer
  const probe = Layer.scopedDiscard(
    Effect.acquireRelease(
      DbClient.pipe(Effect.tap((db) => Effect.sync(() => void acquired.push(db)))),
      (db) => Effect.sync(() => void released.push(db))
    )
  )
  const spy = vi.spyOn(D1, "D1DbLayer").mockImplementation((db) => probe.pipe(Layer.provideMerge(makeLayer(db))))
  onTestFinished(() => spy.mockRestore())
  await Promise.all([worker.scheduled({}, env), worker.scheduled({}, env)])
  for (const table of ["file_deletions", "ingest_jobs", "generation_outcomes"]) {
    expect(queries.filter((query) => query.includes(table))).toHaveLength(2)
  }
  expect(acquired).toHaveLength(2)
  expect(acquired[0]).not.toBe(acquired[1])
  expect(new Set(released)).toEqual(new Set(acquired))
})
