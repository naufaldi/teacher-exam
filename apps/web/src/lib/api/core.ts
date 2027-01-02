import { Either, Match, Schema } from "effect"
import {
  ApiClientError,
  type ApiClientFailure,
  ApiError,
  DecodeClientError,
  NetworkClientError,
  RateLimitedClientError,
  RateLimitedError,
  UnauthorizedClientError,
  UnauthorizedError
} from "../api-errors.js"
import { logClientError } from "../client-log.js"
import { devLog } from "../dev-log.js"
import { clearSessionCache, dropCache, dropCachePrefix, readCache, writeCache } from "./cache.js"

export const API_BASE = import.meta.env["VITE_API_URL"] ?? "/api"

type AuthErrorHandler = (err: UnauthorizedClientError) => void
let onUnauthorized: AuthErrorHandler | null = null

export function setUnauthorizedHandler(handler: AuthErrorHandler | null): void {
  onUnauthorized = handler
}

function throwClientError(err: ApiClientFailure): never {
  return Match.value(err).pipe(
    Match.tag("UnauthorizedClientError", (e) => {
      const legacy = new UnauthorizedError(e.message)
      if (onUnauthorized) onUnauthorized(e)
      throw legacy
    }),
    Match.tag("RateLimitedClientError", (e) => {
      throw new RateLimitedError(e.retryAfterSec, e.message.length > 0 ? e.message : undefined)
    }),
    Match.tag("ApiClientError", ({ code, details, message, status }) => {
      throw new ApiError({ message, code, status, details })
    }),
    Match.tag("NetworkClientError", (e) => {
      throw new Error(e.message)
    }),
    Match.tag("DecodeClientError", (e) => {
      throw new ApiError({ message: e.message, code: "DECODE_ERROR", status: 0 })
    }),
    Match.exhaustive
  ) as never
}

export function unwrapApiEither<A>(result: Either.Either<A, ApiClientFailure>): A {
  if (Either.isLeft(result)) {
    throwClientError(result.left)
  }
  return result.right
}

const PREFETCH_PREFIX = "prefetch:"
const PREFETCH_TTL_MS = 10_000

/** Starts a GET early; the next GET of the same path reuses its result once. */
export function prefetchApi(path: string): void {
  const key = PREFETCH_PREFIX + path
  if (readCache(key)) return
  const value = requestEither<unknown>(path)
  writeCache(key, value, PREFETCH_TTL_MS)
  value.catch(() => dropCache(key))
}

export async function apiFetchEither<T>(
  path: string,
  init?: RequestInit
): Promise<Either.Either<T, ApiClientFailure>> {
  if ((init?.method ?? "GET") !== "GET") {
    dropCachePrefix(PREFETCH_PREFIX)
    return requestEither<T>(path, init)
  }
  const key = PREFETCH_PREFIX + path
  const prefetched = readCache<Either.Either<T, ApiClientFailure>>(key)
  if (!prefetched) return requestEither<T>(path, init)
  dropCache(key)
  return prefetched
}

async function classifyFailure(res: Response): Promise<[scope: string, error: ApiClientFailure]> {
  if (res.status === 401) {
    clearSessionCache()
    const err = new UnauthorizedClientError({})
    if (onUnauthorized) onUnauthorized(err)
    return ["api.unauthorized", err]
  }
  if (res.status === 429) {
    const header = res.headers.get("Retry-After")
    const retryAfterSec = header ? Number(header) : 60
    const err = new RateLimitedClientError({ retryAfterSec: Number.isFinite(retryAfterSec) ? retryAfterSec : 60 })
    return ["api.rate_limited", err]
  }
  const body = await res.json().catch(() => ({ error: res.statusText, code: "UNKNOWN" })) as {
    error?: string
    message?: string
    code?: string
    details?: unknown
  }
  return [
    "api.api_error",
    new ApiClientError({
      message: body.message ?? body.error ?? res.statusText,
      code: body.code ?? "UNKNOWN",
      status: res.status,
      details: body.details
    })
  ]
}

/** Sends a request and returns the successful response or its classified, logged failure. */
async function send(path: string, init: RequestInit): Promise<Either.Either<Response, ApiClientFailure>> {
  const method = init.method ?? "GET"
  const t0 = performance.now()
  const elapsed = () => Math.round(performance.now() - t0)
  const fail = (scope: string, err: ApiClientFailure) => {
    logClientError(err, { scope, path, method })
    return Either.left(err)
  }
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, init)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    devLog("api.fetch", { path, method, ok: false, durationMs: elapsed(), error: message })
    return fail("api.network", new NetworkClientError({ message }))
  }
  devLog("api.fetch", { path, method, status: res.status, ok: res.ok, durationMs: elapsed() })
  return res.ok ? Either.right(res) : fail(...await classifyFailure(res))
}

async function requestEither<T>(path: string, init?: RequestInit): Promise<Either.Either<T, ApiClientFailure>> {
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData
  const headers = isFormData ? { ...init?.headers } : { "Content-Type": "application/json", ...init?.headers }
  const result = await send(path, { credentials: "include", headers, ...init })
  if (Either.isLeft(result)) return Either.left(result.left)
  const res = result.right
  return Either.right(res.status === 204 ? undefined as T : (await res.json()) as T)
}

/** Throws legacy errors — use in TanStack loaders or legacy call sites. */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  return unwrapApiEither(await apiFetchEither<T>(path, init))
}

/** Request options for a JSON body. */
export const jsonBody = (method: "POST" | "PUT" | "PATCH", body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body)
})

/** Fetches a binary export (PDF/DOCX) and triggers a client-side download. */
export async function downloadExport(path: string, fallbackFileName: string): Promise<void> {
  const result = await send(path, { credentials: "include" })
  if (Either.isLeft(result)) throw result.left
  const blob = await result.right.blob()
  const disposition = result.right.headers.get("content-disposition") ?? ""
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? fallbackFileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function decodeEither<A, I>(
  schema: Schema.Schema<A, I, never>,
  raw: unknown
): Either.Either<A, ApiClientFailure> {
  return Either.mapLeft(
    Schema.decodeUnknownEither(schema)(raw),
    () => new DecodeClientError({ message: "Invalid response from server" })
  )
}

export async function fetchDecoded<A, I>(
  path: string,
  schema: Schema.Schema<A, I, never>,
  init?: RequestInit
): Promise<Either.Either<A, ApiClientFailure>> {
  return Either.flatMap(await apiFetchEither<unknown>(path, init), (raw) => decodeEither(schema, raw))
}
