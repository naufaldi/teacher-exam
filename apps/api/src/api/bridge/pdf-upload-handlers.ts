import type { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import type { PdfUploadValidationError } from "../../lib/pdf-upload-service"
import { createPdfUpload, getPdfUploadDetail, listPdfUploads, softDeletePdfUpload } from "../../lib/pdf-upload-service"
import type { ApiDatabaseError } from "../errors/http"
import { createRateLimitChecker, PDF_UPLOAD_RATE_WINDOWS } from "../lib/rate-limit-core"
import { AuthService } from "../services/auth-service"
import type { DbClient } from "../services/db"
import type { ObjectStorage, ObjectStorageError } from "../services/object-storage"

const pdfUploadRateLimit = createRateLimitChecker(PDF_UPLOAD_RATE_WINDOWS)

/** Runs a PDF upload program with the database, object storage and auth services of the host runtime. */
export type PdfUploadRunner = <A, E>(
  effect: Effect.Effect<A, E, DbClient | SqlClient | ObjectStorage | AuthService>
) => Promise<A>

export type PdfUploadHandlers = {
  readonly getList: (request: Request) => Promise<Response>
  readonly getDetail: (request: Request, pdfUploadId: string) => Promise<Response>
  readonly remove: (request: Request, pdfUploadId: string) => Promise<Response>
  readonly post: (request: Request) => Promise<Response>
}

function getUserIdFromRequest(run: PdfUploadRunner, request: Request): Promise<string | null> {
  const headers = new Headers(request.headers)
  return run(Effect.gen(function*() {
    const auth = yield* AuthService
    const session = yield* auth.getSession(headers)
    return session?.user?.id ?? null
  }))
}

function checkPdfUploadRateLimit(userId: string): Response | null {
  const result = pdfUploadRateLimit.check(userId)
  if (!result.allowed) {
    return Response.json(
      {
        error: "Terlalu banyak permintaan. Silakan coba lagi sebentar.",
        code: "RATE_LIMITED",
        retryAfterSec: result.retryAfterSec
      },
      {
        status: 429,
        headers: { "Retry-After": String(result.retryAfterSec) }
      }
    )
  }
  return null
}

function mapPdfUploadError(left: PdfUploadValidationError | ObjectStorageError | ApiDatabaseError): Response {
  if (left._tag === "PdfUploadValidationError") {
    return Response.json({ error: left.message }, { status: left.status })
  }
  if (left._tag === "ObjectStorageError") {
    return Response.json({ error: left.message }, { status: 503 })
  }
  return Response.json({ error: "Database error" }, { status: 500 })
}

export function makePdfUploadHandlers(run: PdfUploadRunner): PdfUploadHandlers {
  async function getList(request: Request): Promise<Response> {
    const userId = await getUserIdFromRequest(run, request)
    if (!userId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const rateLimited = checkPdfUploadRateLimit(userId)
    if (rateLimited !== null) {
      return rateLimited
    }

    const result = await run(
      listPdfUploads(userId).pipe(Effect.either)
    )
    if (result._tag === "Left") {
      return mapPdfUploadError(result.left)
    }
    return Response.json(result.right, { status: 200 })
  }

  async function getDetail(request: Request, pdfUploadId: string): Promise<Response> {
    const userId = await getUserIdFromRequest(run, request)
    if (!userId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const rateLimited = checkPdfUploadRateLimit(userId)
    if (rateLimited !== null) {
      return rateLimited
    }

    const result = await run(
      getPdfUploadDetail(userId, pdfUploadId).pipe(Effect.either)
    )
    if (result._tag === "Left") {
      return mapPdfUploadError(result.left)
    }
    return Response.json(result.right, { status: 200 })
  }

  async function remove(request: Request, pdfUploadId: string): Promise<Response> {
    const userId = await getUserIdFromRequest(run, request)
    if (!userId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const rateLimited = checkPdfUploadRateLimit(userId)
    if (rateLimited !== null) {
      return rateLimited
    }

    const result = await run(
      softDeletePdfUpload(userId, pdfUploadId).pipe(Effect.either)
    )
    if (result._tag === "Left") {
      return mapPdfUploadError(result.left)
    }
    return new Response(null, { status: 204 })
  }

  async function post(request: Request): Promise<Response> {
    const userId = await getUserIdFromRequest(run, request)
    if (!userId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const rateLimited = checkPdfUploadRateLimit(userId)
    if (rateLimited !== null) {
      return rateLimited
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return Response.json({ error: "Invalid multipart body" }, { status: 400 })
    }

    const file = formData.get("file")
    if (!(file instanceof File)) {
      return Response.json({ error: "Field file wajib berisi PDF." }, { status: 400 })
    }

    const result = await run(
      createPdfUpload(userId, file).pipe(Effect.either)
    )

    if (result._tag === "Left") {
      return mapPdfUploadError(result.left)
    }

    return Response.json(result.right, { status: 201 })
  }

  return { getList, getDetail, remove, post }
}
