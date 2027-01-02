import { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"

type CacheEntry = { value: Promise<unknown>; expiresAt: number }

const entries = new Map<string, CacheEntry>()

/** Drops every response held in memory for the signed-in session. */
export function clearSessionCache(): void {
  entries.clear()
}

/** Returns the live entry stored under `key`, if any. */
export function readCache<T>(key: string): Promise<T> | undefined {
  const entry = entries.get(key)
  if (!entry) return undefined
  if (entry.expiresAt <= Date.now()) {
    entries.delete(key)
    return undefined
  }
  return entry.value as Promise<T>
}

/** Stores `value` under `key` and returns a handle to adjust that same entry later. */
export function writeCache<T>(key: string, value: Promise<T>, ttlMs = Number.POSITIVE_INFINITY) {
  const entry: CacheEntry = { value, expiresAt: Date.now() + ttlMs }
  entries.set(key, entry)
  return {
    expireAt: (expiresAt: number) => {
      entry.expiresAt = expiresAt
    },
    drop: () => {
      if (entries.get(key) === entry) entries.delete(key)
    }
  }
}

export function dropCache(key: string): void {
  entries.delete(key)
}

export function dropCachePrefix(prefix: string): void {
  for (const key of entries.keys()) {
    if (key.startsWith(prefix)) entries.delete(key)
  }
}

/** Shares one request per key for the session; failures are not kept. */
export function cachedApiRequest<A>(
  key: string,
  load: () => Promise<Either.Either<A, ApiClientFailure>>
): Promise<Either.Either<A, ApiClientFailure>> {
  const hit = readCache<Either.Either<A, ApiClientFailure>>(key)
  if (hit) return hit
  const value = load()
  const handle = writeCache(key, value)
  value.then((result) => {
    if (Either.isLeft(result)) handle.drop()
  }, () => handle.drop())
  return value
}
