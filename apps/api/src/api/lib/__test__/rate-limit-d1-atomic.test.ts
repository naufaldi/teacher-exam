import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import Database from "better-sqlite3"
import { Effect } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { type RateWindow, setRateLimitD1, takePersistedRateLimitHit } from "../rate-limit-core"

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

// D1 executes each statement atomically but gives no transaction across awaits; yielding before every
// statement lets concurrent requests interleave the way separate Worker isolates do.
function fakeD1(db: Database.Database) {
  return {
    prepare: (query: string) => ({
      bind: (...params: Array<unknown>) => ({
        run: async () => {
          await tick()
          return { meta: { changes: db.prepare(query).run(...params).changes } }
        },
        first: async <T = unknown>() => {
          await tick()
          const statement = db.prepare(query)
          const row = (statement.reader ? statement.get(...params) : (statement.run(...params), undefined)) as T
          return row ?? null
        }
      })
    })
  }
}

async function d1Store() {
  const file = join(mkdtempSync(join(tmpdir(), "rate-limit-d1-")), "d1.sqlite")
  await applySqliteMigrations(file)
  const db = new Database(file)
  setRateLimitD1(fakeD1(db))
  return db
}

afterEach(() => setRateLimitD1(undefined))

const WINDOWS: ReadonlyArray<RateWindow> = [{ windowMs: 60_000, max: 5 }, { windowMs: 3_600_000, max: 30 }]
const T0 = 1_800_000_000_000
const hit = (nowMs: number) =>
  Effect.runPromise(takePersistedRateLimitHit("credential-sign-in:ip:203.0.113.7", WINDOWS, nowMs))
const stored = (db: Database.Database) =>
  JSON.parse(
    (db.prepare("SELECT hits FROM rate_limit_counters WHERE bucket_key = ?").get(
      "credential-sign-in:ip:203.0.113.7"
    ) as {
      hits: string
    }).hits
  ) as Record<string, Array<number>>

describe("persisted rate limit on D1", () => {
  it("lets exactly the limit through when 20 requests race on one key", async () => {
    const db = await d1Store()

    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => hit(T0 + i)))

    expect(results.filter((result) => result.allowed)).toHaveLength(5)
    expect(stored(db)["60000"]).toHaveLength(5)
    expect(stored(db)["3600000"]).toHaveLength(5)
  })

  it("never records more hits than it allowed, even when contention outlasts the retries", async () => {
    const db = await d1Store()

    const results = await Promise.all(Array.from({ length: 60 }, (_, i) => hit(T0 + i)))
    const allowed = results.filter((result) => result.allowed).length

    expect(allowed).toBeLessThanOrEqual(5)
    expect(stored(db)["60000"]).toHaveLength(allowed)
  })

  it("keeps the sliding window: denies until the oldest hit expires, then prunes it and allows again", async () => {
    const db = await d1Store()
    for (let i = 0; i < 5; i++) expect((await hit(T0 + i * 1_000)).allowed).toBe(true)

    expect(await hit(T0 + 30_000)).toEqual({ allowed: false, retryAfterSec: 30 })
    expect(await hit(T0 + 60_001)).toEqual({ allowed: true })

    expect(stored(db)["60000"]).toEqual([T0 + 1_000, T0 + 2_000, T0 + 3_000, T0 + 4_000, T0 + 60_001])
    expect(stored(db)["3600000"]).toHaveLength(6)
  })
})
