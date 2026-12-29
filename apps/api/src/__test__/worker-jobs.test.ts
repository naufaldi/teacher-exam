import { Effect, Layer } from "effect"
import { expect, test, vi } from "vitest"
import * as D1 from "../api/services/d1-db"
import { DbClient } from "../api/services/db"
import worker from "../worker"
import { getWorkerRuntime } from "../worker-runtime"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

test("overlapping cron ticks each release one job context and continue past failed phases", async () => {
  const queries: Array<string> = []
  const env = {
    DB: {
      prepare(query: string) {
        queries.push(query)
        if (query.includes("file_deletions") || query.includes("ingest_jobs")) throw new Error("D1 unavailable")
        const statement = {
          all: async () => ({ results: [] }),
          run: async () => ({}),
          raw: async () => [],
          first: async () => null
        }
        return { ...statement, bind: () => statement }
      }
    }
  }
  await getWorkerRuntime(env)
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
  try {
    await Promise.all([worker.scheduled({}, env), worker.scheduled({}, env)])
    for (const table of ["file_deletions", "ingest_jobs", "generation_outcomes"]) {
      expect(queries.filter((query) => query.includes(table))).toHaveLength(2)
    }
    expect(acquired).toHaveLength(2)
    expect(acquired[0]).not.toBe(acquired[1])
    expect(new Set(released)).toEqual(new Set(acquired))
  } finally {
    spy.mockRestore()
  }
})
