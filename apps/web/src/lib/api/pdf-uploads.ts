import type { PdfUploadDetail, PdfUploadListResponse, PdfUploadResponse } from "@teacher-exam/shared"
import { PdfUploadDetailSchema, PdfUploadListResponseSchema, PdfUploadResponseSchema } from "@teacher-exam/shared"
import type { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { apiFetchEither, fetchDecoded } from "./core.js"

export const pdfUploadsApi = {
  get: (id: string): Promise<Either.Either<PdfUploadDetail, ApiClientFailure>> =>
    fetchDecoded(`/pdf-uploads/${id}`, PdfUploadDetailSchema),
  list: (): Promise<Either.Either<PdfUploadListResponse, ApiClientFailure>> =>
    fetchDecoded("/pdf-uploads", PdfUploadListResponseSchema),
  create: (file: File): Promise<Either.Either<PdfUploadResponse, ApiClientFailure>> => {
    const form = new FormData()
    form.append("file", file)
    return fetchDecoded("/pdf-uploads", PdfUploadResponseSchema, {
      method: "POST",
      body: form
    })
  },
  remove: (id: string) => apiFetchEither<void>(`/pdf-uploads/${id}`, { method: "DELETE" })
}
