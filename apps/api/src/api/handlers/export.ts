import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import * as HttpServerResponse from "@effect/platform/HttpServerResponse"
import { user } from "@teacher-exam/db"
import {
  BLANK_SCHOOL_NAME,
  displayExamTitle,
  type ExportFormat,
  type ExportUrlParams,
  resolveExamSchoolName,
  resolveExamSubjectLabel,
  type SchoolKop
} from "@teacher-exam/shared"
import { eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { fetchExamWithQuestions, fetchPublicExamWithQuestions } from "../../lib/exams-query"
import { TeacherExamApi } from "../definition"
import { ApiExportFailed } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { userContext } from "../lib/route-kit"
import { ExportService, type ExportServiceApi } from "../services/export-service"
import { badRequest, notFound } from "./http-errors"

const UserKopRowSchema = Schema.Struct({
  school: Schema.optional(Schema.NullOr(Schema.String)),
  schoolAddress: Schema.optional(Schema.NullOr(Schema.String)),
  schoolLogo: Schema.optional(Schema.NullOr(Schema.String))
})

const CONTENT_TYPES: Record<ExportFormat, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
}

function kopFromUserRow(row: unknown, exam: { status: string; schoolName: string | null }): SchoolKop {
  const decoded = Schema.decodeUnknownEither(UserKopRowSchema)(row ?? {})
  const kop = decoded._tag === "Right" ? decoded.right : {}
  return {
    name: resolveExamSchoolName(exam, kop.school ?? null) || BLANK_SCHOOL_NAME,
    address: kop.schoolAddress?.trim() ?? "",
    logoDataUrl: kop.schoolLogo ?? null
  }
}

function download(
  exam: Parameters<ExportServiceApi["exportExamPdf"]>[0],
  title: string,
  { format, variant = "soal" }: ExportUrlParams
) {
  return Effect.gen(function*() {
    const exportService = yield* ExportService
    const render = format === "pdf"
      ? exportService.exportExamPdf(exam, { variant })
      : exportService.exportExamDocx(exam, { variant })
    const bytes = yield* render.pipe(
      Effect.catchTag("ExportError", (e) =>
        Effect.zipRight(
          Effect.logWarning("export_failed", { reason: e.reason }),
          Effect.fail(
            new ApiExportFailed({ error: "Berkas gagal dibuat. Coba unduh lagi sebentar lagi.", code: "EXPORT_FAILED" })
          )
        ))
    )
    const base = title.replaceAll(/[^\w\-.\s]/g, "").trim().replaceAll(/\s+/g, "_").slice(0, 80) || "ujian"
    const token = variant === "soal" ? "" : `-${variant.replaceAll("_", "-")}`
    return HttpServerResponse.fromWeb(
      new Response(bytes, {
        status: 200,
        headers: {
          "Content-Type": CONTENT_TYPES[format],
          "Content-Disposition": `attachment; filename="${base}${token}.${format}"`,
          "Content-Length": String(bytes.byteLength)
        }
      })
    )
  })
}

export const ExportsLive = HttpApiBuilder.group(
  TeacherExamApi,
  "exports",
  (handlers) =>
    handlers.handleRaw("exportExam", ({ path, urlParams }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const exam = yield* fetchExamWithQuestions(path.id)
        if (!exam || exam.userId !== userId) return yield* notFound("Exam not found")
        if (exam.status !== "final") return yield* badRequest("Exam must be finalized before exporting")
        const [owner] = yield* runDb(db.select().from(user).where(eq(user.id, userId)).limit(1))
        const examWithKop = { ...exam, kop: kopFromUserRow(owner, exam) }
        return yield* download(examWithKop, displayExamTitle(exam.title), urlParams)
      }))
)

export const PublicExportsLive = HttpApiBuilder.group(
  TeacherExamApi,
  "publicExports",
  (handlers) =>
    handlers.handleRaw("exportPublicExam", ({ path, urlParams }) =>
      Effect.gen(function*() {
        const exam = yield* fetchPublicExamWithQuestions(path.slug)
        if (!exam) return yield* notFound("Public exam not found")
        return yield* download(exam, `${resolveExamSubjectLabel(exam)} · Kelas ${exam.grade}`, urlParams)
      }))
)
