import type { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import { ParseSpeeds } from "pdf-lib"
import type { PdfUploadValidationError, ReceivedPdf } from "../../lib/pdf-upload-service"
import {
  createPdfUpload,
  getPdfUploadDetail,
  listPdfUploads,
  MAX_PDF_BYTES,
  PDF_TOO_LARGE_MESSAGE,
  softDeletePdfUpload
} from "../../lib/pdf-upload-service"
import type { ApiDatabaseError } from "../errors/http"
import { createRateLimitChecker, PDF_UPLOAD_RATE_WINDOWS } from "../lib/rate-limit-core"
import { AuthService } from "../services/auth-service"
import type { DbClient } from "../services/db"
import type { ObjectStorage, ObjectStorageError } from "../services/object-storage"
import { formBoundary, readSingleFileForm } from "./single-file-form"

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

const MULTIPART_OVERHEAD_BYTES = 64 * 1024
const MAX_UPLOAD_BODY_BYTES = MAX_PDF_BYTES + MULTIPART_OVERHEAD_BYTES

function pdfTooLargeResponse(): Response {
  return Response.json({ error: PDF_TOO_LARGE_MESSAGE }, { status: 413 })
}

function declaredContentLength(request: Request): number | null {
  const header = request.headers.get("content-length")
  if (header === null || !/^\d+$/.test(header.trim())) return null
  return Number(header.trim())
}

type UploadedFile =
  | { readonly _tag: "Received"; readonly file: File | ReceivedPdf }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "TooLarge" }
  | { readonly _tag: "Invalid" }

type RequestBody = Pick<Request, "arrayBuffer" | "formData">

async function parseWithNativeParser(body: RequestBody): Promise<UploadedFile> {
  const file = (await body.formData()).get("file")
  return file instanceof File ? { _tag: "Received", file } : { _tag: "Missing" }
}

/**
 * The native parser copies the PDF out of the body and `File` copies it again on read. The body our web
 * client sends is read into one buffer and used in place; every other body goes to the native parser.
 */
async function parseUploadedFile(
  body: RequestBody,
  contentType: string | null,
  onError: () => UploadedFile
): Promise<UploadedFile> {
  try {
    const boundary = formBoundary(contentType)
    if (contentType === null || boundary === null) return await parseWithNativeParser(body)
    const bytes = Buffer.from(await body.arrayBuffer())
    const file = readSingleFileForm(bytes, boundary)
    if (file !== null) return { _tag: "Received", file }
    return await parseWithNativeParser(new Response(bytes, { headers: { "content-type": contentType } }))
  } catch {
    return onError()
  }
}

/**
 * Reads the uploaded file without ever buffering a body over the PDF limit plus multipart overhead.
 * A decimal Content-Length frames the body (workerd and Node's HTTP parser deliver exactly that many
 * bytes), so it is checked up front. A body without one (chunked) is counted as it streams and
 * abandoned once it passes the limit.
 */
function readUploadedFileWithinLimit(request: Request): Promise<UploadedFile> {
  const contentType = request.headers.get("content-type")
  const declared = declaredContentLength(request)
  if (declared !== null && declared > MAX_UPLOAD_BODY_BYTES) return Promise.resolve({ _tag: "TooLarge" })
  if (declared !== null || request.body === null) {
    return parseUploadedFile(request, contentType, () => ({ _tag: "Invalid" }))
  }
  let tooLarge = false
  let received = 0
  const counted = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength
        if (received > MAX_UPLOAD_BODY_BYTES) {
          tooLarge = true
          controller.error(new RangeError("PDF upload body exceeds the size limit"))
          return
        }
        controller.enqueue(chunk)
      }
    })
  )
  const bounded = new Response(counted, contentType === null ? {} : { headers: { "content-type": contentType } })
  return parseUploadedFile(bounded, contentType, () => (tooLarge ? { _tag: "TooLarge" } : { _tag: "Invalid" }))
}

/**
 * `pageCountSpeed` is `Fastest` on Workers, where an isolate has 128 MB and overlapping parses add up. The
 * Node server keeps the yielding default, so a PDF with many objects does not stall its other requests.
 * `ingestNow` processes uploads inside the request on Workers, where the queue only runs once a minute.
 */
export function makePdfUploadHandlers(
  run: PdfUploadRunner,
  pageCountSpeed: ParseSpeeds = ParseSpeeds.Slow,
  ingestNow = false
): PdfUploadHandlers {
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

    const uploaded = await readUploadedFileWithinLimit(request)
    if (uploaded._tag === "TooLarge") {
      return pdfTooLargeResponse()
    }
    if (uploaded._tag === "Invalid") {
      return Response.json({ error: "Invalid multipart body" }, { status: 400 })
    }
    if (uploaded._tag === "Missing") {
      return Response.json({ error: "Field file wajib berisi PDF." }, { status: 400 })
    }

    const result = await run(
      createPdfUpload(userId, uploaded.file, pageCountSpeed, ingestNow).pipe(Effect.either)
    )

    if (result._tag === "Left") {
      return mapPdfUploadError(result.left)
    }

    return Response.json(result.right, { status: 201 })
  }

  return { getList, getDetail, remove, post }
}
