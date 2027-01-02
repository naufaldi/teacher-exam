import { PdfUploadDetailSchema, PdfUploadListResponseSchema, PdfUploadResponseSchema } from "@teacher-exam/shared"
import { apiFetchEither, fetchDecoded } from "./core.js"

export const pdfUploadsApi = {
  get: (id: string) => fetchDecoded(`/pdf-uploads/${id}`, PdfUploadDetailSchema),
  list: () => fetchDecoded("/pdf-uploads", PdfUploadListResponseSchema),
  create: (file: File) => {
    const form = new FormData()
    form.append("file", file)
    return fetchDecoded("/pdf-uploads", PdfUploadResponseSchema, {
      method: "POST",
      body: form
    })
  },
  remove: (id: string) => apiFetchEither<void>(`/pdf-uploads/${id}`, { method: "DELETE" })
}
