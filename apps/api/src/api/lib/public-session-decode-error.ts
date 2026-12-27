const PUBLIC_SESSION_PATH = /^\/api\/sessions\/[^/]+(\/(start|answers|submit))?$/

export async function sanitizePublicSessionDecodeError(
  request: Request,
  response: Response
): Promise<Response> {
  if (response.status !== 400) return response
  if (!PUBLIC_SESSION_PATH.test(new URL(request.url).pathname)) return response
  let body: unknown
  try {
    body = await response.clone().json()
  } catch {
    return response
  }
  if (typeof body !== "object" || body === null || !("_tag" in body) || body._tag !== "HttpApiDecodeError") {
    return response
  }
  const headers = new Headers(response.headers)
  headers.set("Content-Type", "application/json; charset=utf-8")
  headers.delete("Content-Length")
  return new Response(JSON.stringify({ error: "Data jawaban tidak valid", code: "BAD_REQUEST" }), {
    status: 400,
    headers
  })
}
