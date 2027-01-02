import type {
  CreateTemplateInput,
  ExamGenerateConfig,
  ExamTemplate,
  TemplateApplyResponse,
  UpdateTemplateInput
} from "@teacher-exam/shared"
import { ExamGenerateConfigSchema, ExamTemplateSchema, TemplateApplyResponseSchema } from "@teacher-exam/shared"
import type { Either } from "effect"
import { Schema } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { apiFetchEither, fetchDecoded } from "./core.js"

export const templatesApi = {
  fromExam: (examId: string): Promise<Either.Either<ExamGenerateConfig, ApiClientFailure>> =>
    fetchDecoded(`/exams/${encodeURIComponent(examId)}/generate-config`, ExamGenerateConfigSchema),
  list: (): Promise<Either.Either<ReadonlyArray<ExamTemplate>, ApiClientFailure>> =>
    fetchDecoded("/templates", Schema.Array(ExamTemplateSchema)),
  create: (
    input: CreateTemplateInput
  ): Promise<Either.Either<ExamTemplate, ApiClientFailure>> =>
    fetchDecoded("/templates", ExamTemplateSchema, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  update: (
    id: string,
    body: UpdateTemplateInput
  ): Promise<Either.Either<ExamTemplate, ApiClientFailure>> =>
    fetchDecoded(`/templates/${id}`, ExamTemplateSchema, {
      method: "PATCH",
      body: JSON.stringify(body)
    }),
  remove: (id: string) => apiFetchEither<void>(`/templates/${id}`, { method: "DELETE" }),
  apply: (id: string): Promise<Either.Either<TemplateApplyResponse, ApiClientFailure>> =>
    fetchDecoded(`/templates/${id}/apply`, TemplateApplyResponseSchema, { method: "POST" })
}
