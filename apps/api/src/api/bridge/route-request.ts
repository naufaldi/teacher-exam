import { applyCors, corsPreflightResponse } from "../auth-cors"
import type { PdfUploadHandlers } from "./pdf-upload-handlers"

type Handler = (request: Request) => Promise<Response>

export type ApiRoutes = {
  readonly auth: Handler
  readonly pdfUploads: PdfUploadHandlers
  readonly api: Handler
}

function pdfUploadRoute(request: Request, pathname: string, handlers: PdfUploadHandlers): Promise<Response> | null {
  const detail = /^\/api\/pdf-uploads\/([^/]+)$/.exec(pathname)
  if (pathname !== "/api/pdf-uploads" && detail === null) return null
  if (request.method === "OPTIONS") return Promise.resolve(corsPreflightResponse(request))
  if (detail === null) {
    if (request.method === "GET") return handlers.getList(request)
    if (request.method === "POST") return handlers.post(request)
    return null
  }
  const pdfUploadId = detail[1] ?? ""
  if (request.method === "GET") return handlers.getDetail(request, pdfUploadId)
  if (request.method === "DELETE") return handlers.remove(request, pdfUploadId)
  return null
}

/** Sends a request to better-auth, the PDF upload handlers or the HttpApi handler. */
export async function routeApiRequest(request: Request, routes: ApiRoutes): Promise<Response> {
  const { pathname } = new URL(request.url)
  if (pathname.startsWith("/api/auth/")) {
    if (request.method === "OPTIONS") return corsPreflightResponse(request)
    return applyCors(request, await routes.auth(request))
  }
  const pdfUpload = pdfUploadRoute(request, pathname, routes.pdfUploads)
  return pdfUpload === null ? routes.api(request) : applyCors(request, await pdfUpload)
}
