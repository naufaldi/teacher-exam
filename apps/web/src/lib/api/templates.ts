import {
  type CreateTemplateInput,
  ExamGenerateConfigSchema,
  ExamTemplateSchema,
  TemplateApplyResponseSchema,
  type UpdateTemplateInput
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { apiFetchEither, fetchDecoded, jsonBody } from "./core.js"

export const templatesApi = {
  fromExam: (examId: string) =>
    fetchDecoded(`/exams/${encodeURIComponent(examId)}/generate-config`, ExamGenerateConfigSchema),
  list: () => fetchDecoded("/templates", Schema.Array(ExamTemplateSchema)),
  create: (input: CreateTemplateInput) => fetchDecoded("/templates", ExamTemplateSchema, jsonBody("POST", input)),
  update: (id: string, body: UpdateTemplateInput) =>
    fetchDecoded(`/templates/${id}`, ExamTemplateSchema, jsonBody("PATCH", body)),
  remove: (id: string) => apiFetchEither<void>(`/templates/${id}`, { method: "DELETE" }),
  apply: (id: string) => fetchDecoded(`/templates/${id}/apply`, TemplateApplyResponseSchema, { method: "POST" })
}
