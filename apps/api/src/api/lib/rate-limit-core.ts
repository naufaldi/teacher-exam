import { resolveSqliteFilename } from "@teacher-exam/db/sqlite-path"
import Database from "better-sqlite3"
import { Data, Effect, Match, Schema } from "effect"

export type RateWindow = {
  readonly windowMs: number
  readonly max: number
}

type Bucket = {
  readonly hits: Array<Array<number>>
}

export type RateLimitCheckResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterSec: number }

export type RateLimitChecker = {
  check(userId: string): RateLimitCheckResult
  reset(): void
}

const HitsSchema = Schema.Record({
  key: Schema.String,
  value: Schema.Array(Schema.Number)
})

export class RateLimitStoreError extends Data.TaggedError("RateLimitStoreError")<{
  readonly message: string
}> {}

export function decideRateLimit(
  seriesByWindow: ReadonlyArray<ReadonlyArray<number>>,
  windows: ReadonlyArray<RateWindow>,
  nowMs: number
): { readonly result: RateLimitCheckResult; readonly next: Array<Array<number>> } {
  const pruned = windows.map((window, index) => {
    const cutoff = nowMs - window.windowMs
    return (seriesByWindow[index] ?? []).filter((hit) => hit > cutoff)
  })

  let retryAfterMs = 0
  for (let index = 0; index < windows.length; index++) {
    const window = windows[index]!
    const series = pruned[index]!
    if (series.length >= window.max && series[0] !== undefined) {
      const wait = series[0] + window.windowMs - nowMs
      if (wait > retryAfterMs) retryAfterMs = wait
    }
  }

  if (retryAfterMs > 0) {
    return {
      result: {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000))
      },
      next: pruned
    }
  }

  return {
    result: { allowed: true },
    next: pruned.map((series) => [...series, nowMs])
  }
}

export function createRateLimitChecker(
  windows: ReadonlyArray<RateWindow>,
  opts: { now?: () => number } = {}
): RateLimitChecker {
  if (windows.length === 0) {
    throw new Error("createRateLimitChecker requires at least one window")
  }
  const now = opts.now ?? (() => Date.now())
  const buckets = new Map<string, Bucket>()

  return {
    check(userId: string): RateLimitCheckResult {
      const bucket = buckets.get(userId) ?? { hits: windows.map(() => []) }
      const decision = decideRateLimit(bucket.hits, windows, now())
      buckets.set(userId, { hits: decision.next })
      return decision.result
    },
    reset() {
      buckets.clear()
    }
  }
}

export const GLOBAL_RATE_WINDOWS: ReadonlyArray<RateWindow> = [{ windowMs: 60_000, max: 60 }]

export const AI_GENERATE_RATE_WINDOWS: ReadonlyArray<RateWindow> = [
  { windowMs: 60_000, max: 5 },
  { windowMs: 24 * 60 * 60_000, max: 30 }
]

export const PDF_UPLOAD_RATE_WINDOWS: ReadonlyArray<RateWindow> = [
  { windowMs: 60_000, max: 10 },
  { windowMs: 24 * 60 * 60_000, max: 50 }
]

export function persistedRateLimitsEnabled(): boolean {
  return process.env["VITEST"] !== "true"
}

type D1RateLimit = {
  prepare: (query: string) => {
    bind: (...params: Array<unknown>) => {
      run: () => Promise<unknown>
      first: <T = unknown>() => Promise<T | null>
    }
  }
}

const D1_CAS_ATTEMPTS = 25

let sqlite: Database.Database | undefined
let d1: D1RateLimit | undefined

export function setRateLimitD1(binding: D1RateLimit | undefined): void {
  d1 = binding
}

function rateLimitDb(): Database.Database {
  if (sqlite !== undefined) return sqlite
  const databaseUrl = process.env["DATABASE_URL"]
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error("DATABASE_URL is not set")
  }
  sqlite = new Database(resolveSqliteFilename(databaseUrl))
  sqlite.pragma("foreign_keys = ON")
  sqlite.pragma("busy_timeout = 5000")
  return sqlite
}

export async function closeRateLimitStore(): Promise<void> {
  if (sqlite === undefined) return
  const current = sqlite
  sqlite = undefined
  current.close()
}

function seriesFromStoredHits(raw: unknown, windows: ReadonlyArray<RateWindow>): Array<Array<number>> {
  const parsed = typeof raw === "string" ? parseHitsJson(raw) : (raw ?? {})
  const decoded = Schema.decodeUnknownEither(HitsSchema)(parsed)
  return Match.value(decoded).pipe(
    Match.tag("Left", () => windows.map(() => [])),
    Match.tag("Right", (right) => windows.map((window) => [...(right.right[String(window.windowMs)] ?? [])])),
    Match.exhaustive
  )
}

function parseHitsJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return {}
  }
}

function hitsPayload(
  next: ReadonlyArray<ReadonlyArray<number>>,
  windows: ReadonlyArray<RateWindow>
): string {
  const hits: Record<string, Array<number>> = {}
  for (let index = 0; index < windows.length; index++) {
    const window = windows[index]!
    hits[String(window.windowMs)] = [...(next[index] ?? [])]
  }
  return JSON.stringify(hits)
}

async function writePersistedHit(
  key: string,
  windows: ReadonlyArray<RateWindow>,
  nowMs: number
): Promise<RateLimitCheckResult> {
  if (windows.length === 0) {
    throw new Error("takePersistedRateLimitHit requires at least one window")
  }
  if (d1 !== undefined) {
    await d1.prepare(
      `INSERT INTO rate_limit_counters (bucket_key, hits)
       VALUES (?, '{}')
       ON CONFLICT (bucket_key) DO NOTHING`
    ).bind(key).run()
    // D1 has no transaction across awaits, so the read-decide-write is a compare-and-swap on the stored
    // hits: the update only lands if nobody wrote since this request read, otherwise it rereads and retries.
    for (let attempt = 0; attempt < D1_CAS_ATTEMPTS; attempt++) {
      const selected = await d1.prepare(
        "SELECT hits FROM rate_limit_counters WHERE bucket_key = ?"
      ).bind(key).first<{ hits: string }>()
      const current = selected?.hits ?? "{}"
      const decision = decideRateLimit(seriesFromStoredHits(current, windows), windows, nowMs)
      const swapped = await d1.prepare(
        "UPDATE rate_limit_counters SET hits = ?, updated_at = ? WHERE bucket_key = ? AND hits = ? RETURNING bucket_key"
      ).bind(hitsPayload(decision.next, windows), Date.now(), key, current).first<{ bucket_key: string }>()
      if (swapped !== null) return decision.result
    }
    return { allowed: false, retryAfterSec: 1 }
  }

  const db = rateLimitDb()
  const write = db.transaction(() => {
    db.prepare(
      `INSERT INTO rate_limit_counters (bucket_key, hits)
       VALUES (?, '{}')
       ON CONFLICT (bucket_key) DO NOTHING`
    ).run(key)
    const selected = db.prepare(
      "SELECT hits FROM rate_limit_counters WHERE bucket_key = ?"
    ).get(key) as { hits: unknown } | undefined
    const decision = decideRateLimit(seriesFromStoredHits(selected?.hits, windows), windows, nowMs)
    db.prepare(
      "UPDATE rate_limit_counters SET hits = ?, updated_at = ? WHERE bucket_key = ?"
    ).run(hitsPayload(decision.next, windows), Date.now(), key)
    return decision.result
  })
  return write()
}

export function takePersistedRateLimitHit(
  key: string,
  windows: ReadonlyArray<RateWindow>,
  nowMs: number
): Effect.Effect<RateLimitCheckResult, RateLimitStoreError> {
  return Effect.tryPromise({
    try: () => writePersistedHit(key, windows, nowMs),
    catch: (cause) =>
      new RateLimitStoreError({
        message: cause instanceof Error ? cause.message : String(cause)
      })
  })
}
