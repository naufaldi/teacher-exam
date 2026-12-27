import { Effect } from "effect"
import { type RateLimitCheckResult, type RateWindow, takePersistedRateLimitHit } from "../api/lib/rate-limit-core"
import { publicBankClientKey, TEACHER_EXAM_PEER_HEADER } from "../api/middleware/ip-rate-limit"

export const CREDENTIAL_SIGN_IN_CLIENT_WINDOWS: ReadonlyArray<RateWindow> = [
  { windowMs: 60_000, max: 5 },
  { windowMs: 60 * 60_000, max: 30 }
]

export const CREDENTIAL_SIGN_IN_EMAIL_WINDOWS: ReadonlyArray<RateWindow> = [{ windowMs: 15 * 60_000, max: 10 }]

export type TakeRateLimitHit = (key: string, windows: ReadonlyArray<RateWindow>) => Promise<RateLimitCheckResult>

type AuthHandler = (request: Request) => Promise<Response>

export const takePersistedHit: TakeRateLimitHit = (key, windows) =>
  Effect.runPromise(takePersistedRateLimitHit(key, windows, Date.now()))

function isCredentialSignIn(request: Request): boolean {
  return request.method === "POST" && new URL(request.url).pathname.endsWith("/auth/sign-in/email")
}

async function submittedEmail(request: Request): Promise<string> {
  try {
    const body: unknown = await request.clone().json()
    if (typeof body !== "object" || body === null) return ""
    const email = Reflect.get(body, "email")
    return typeof email === "string" ? email.trim().toLowerCase().slice(0, 320) : ""
  } catch {
    return ""
  }
}

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
}

function tooManyAttempts(retryAfterSec: number): Response {
  return json(
    429,
    {
      code: "RATE_LIMITED",
      message: "Terlalu banyak percobaan masuk. Coba lagi nanti.",
      retryAfterSec
    },
    { "retry-after": String(retryAfterSec) }
  )
}

/**
 * Persisted brute-force limit for password sign-in (the super admin's only way in).
 * Counts per client and per submitted email, and refuses sign-in when the store is unavailable.
 */
export function withCredentialSignInGuard(
  handler: AuthHandler,
  clientKey: (request: Request) => string,
  take: TakeRateLimitHit = takePersistedHit
): AuthHandler {
  return async (request) => {
    if (!isCredentialSignIn(request)) return handler(request)
    try {
      const byClient = await take(`credential-sign-in:${clientKey(request)}`, CREDENTIAL_SIGN_IN_CLIENT_WINDOWS)
      if (!byClient.allowed) return tooManyAttempts(byClient.retryAfterSec)
      const email = await submittedEmail(request)
      const byEmail = await take(`credential-sign-in:email:${email}`, CREDENTIAL_SIGN_IN_EMAIL_WINDOWS)
      if (!byEmail.allowed) return tooManyAttempts(byEmail.retryAfterSec)
    } catch {
      return json(503, { code: "SIGN_IN_UNAVAILABLE", message: "Masuk sedang tidak tersedia. Coba lagi nanti." })
    }
    return handler(request)
  }
}

/** Node bridge: the socket peer is stamped by the bridge; cf-connecting-ip counts only from a trusted proxy. */
export function nodeSignInClientKey(request: Request): string {
  return publicBankClientKey(request.headers.get("cf-connecting-ip") ?? undefined, {
    remoteAddress: request.headers.get(TEACHER_EXAM_PEER_HEADER) ?? undefined
  })
}

/** Workers: Cloudflare sets cf-connecting-ip itself and clients cannot override it. */
export function workerSignInClientKey(request: Request): string {
  const ip = request.headers.get("cf-connecting-ip")?.trim() ?? ""
  return ip.length > 0 && ip.length <= 45 ? `ip:${ip}` : "ip:unknown"
}
