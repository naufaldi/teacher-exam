import { Effect } from "effect"
import { withHttpSpan } from "../telemetry"

type Handler = (request: Request) => Promise<Response>

const PUBLIC_SESSION_PATH = /^\/api\/sessions\/[^/]+(\/(start|answers|submit))?$/

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.clone().json()
  } catch {
    return undefined
  }
}

function jsonResponse(response: Response, status: number, body: unknown, headers = new Headers(response.headers)) {
  headers.set("Content-Type", "application/json; charset=utf-8")
  return new Response(JSON.stringify(body), { status, headers })
}

async function attachRateLimitHeaders(response: Response): Promise<Response> {
  if (response.status !== 429) return response
  try {
    const bodyText = await response.clone().text()
    const body = JSON.parse(bodyText) as { retryAfterSec?: number }
    if (typeof body.retryAfterSec !== "number") return response
    const headers = new Headers(response.headers)
    headers.set("Retry-After", String(body.retryAfterSec))
    return new Response(bodyText, { status: response.status, headers })
  } catch {
    return response
  }
}

async function sanitizePublicSessionDecodeError(request: Request, response: Response): Promise<Response> {
  if (response.status !== 400 || !PUBLIC_SESSION_PATH.test(new URL(request.url).pathname)) return response
  const body = await readJson(response)
  if (typeof body !== "object" || body === null || !("_tag" in body) || body._tag !== "HttpApiDecodeError") {
    return response
  }
  const headers = new Headers(response.headers)
  headers.delete("Content-Length")
  return jsonResponse(response, 400, { error: "Data jawaban tidak valid", code: "BAD_REQUEST" }, headers)
}

async function adjustGenerateResponseStatus(request: Request, response: Response): Promise<Response> {
  if (request.method !== "POST" || response.status !== 201) return response
  if (new URL(request.url).pathname !== "/api/ai/generate") return response
  const body = await readJson(response)
  if (typeof body === "object" && body !== null && "jobId" in body && "examId" in body && !("questions" in body)) {
    return jsonResponse(response, 202, body)
  }
  return response
}

/** Applies the response rewrites every host of the HttpApi handler shares. */
export async function finishApiResponse(request: Request, response: Response): Promise<Response> {
  const withRateLimit = await attachRateLimitHeaders(response)
  return adjustGenerateResponseStatus(request, await sanitizePublicSessionDecodeError(request, withRateLimit))
}

/** Serves HttpApi requests inside a trace span and applies the shared response rewrites. */
export function tracedApiHandler(
  handler: Handler,
  run: (effect: Effect.Effect<Response>) => Promise<Response>
): Handler {
  return async (request) => {
    const { pathname } = new URL(request.url)
    const response = await run(withHttpSpan(request.method, pathname, Effect.promise(() => handler(request))))
    return finishApiResponse(request, response)
  }
}
