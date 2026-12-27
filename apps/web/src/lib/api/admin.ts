import {
  AdminAuditEntrySchema,
  AdminClassSchema,
  AdminExamDetailSchema,
  AdminExamSchema,
  AdminMaterialSchema,
  AdminOverviewSchema,
  AdminSessionSchema,
  AdminSubmissionSchema,
  AdminUserSchema
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { apiFetchEither, fetchDecoded } from "./core.js"

const qs = (q?: string) => (q !== undefined && q.trim().length > 0 ? `?q=${encodeURIComponent(q.trim())}` : "")

const confirmBody = (confirm: string): RequestInit => ({
  method: "POST",
  body: JSON.stringify({ confirm })
})

export const adminApi = {
  overview: () => fetchDecoded("/admin/overview", AdminOverviewSchema),
  users: (q?: string) => fetchDecoded(`/admin/users${qs(q)}`, Schema.Array(AdminUserSchema)),
  deleteUser: (id: string, confirm: string) =>
    apiFetchEither<void>(`/admin/users/${encodeURIComponent(id)}/delete`, confirmBody(confirm)),
  exams: (q?: string) => fetchDecoded(`/admin/exams${qs(q)}`, Schema.Array(AdminExamSchema)),
  exam: (id: string) => fetchDecoded(`/admin/exams/${encodeURIComponent(id)}`, AdminExamDetailSchema),
  setExamVisibility: (id: string, isPublic: boolean) =>
    fetchDecoded(`/admin/exams/${encodeURIComponent(id)}/visibility`, AdminExamSchema, {
      method: "POST",
      body: JSON.stringify({ isPublic })
    }),
  deleteExam: (id: string, confirm: string) =>
    apiFetchEither<void>(`/admin/exams/${encodeURIComponent(id)}/delete`, confirmBody(confirm)),
  classes: (q?: string) => fetchDecoded(`/admin/classes${qs(q)}`, Schema.Array(AdminClassSchema)),
  deleteClass: (id: string, confirm: string) =>
    apiFetchEither<void>(`/admin/classes/${encodeURIComponent(id)}/delete`, confirmBody(confirm)),
  sessions: (q?: string) => fetchDecoded(`/admin/sessions${qs(q)}`, Schema.Array(AdminSessionSchema)),
  closeSession: (id: string) =>
    apiFetchEither<void>(`/admin/sessions/${encodeURIComponent(id)}/close`, { method: "POST" }),
  submissions: (id: string) =>
    fetchDecoded(`/admin/sessions/${encodeURIComponent(id)}/submissions`, Schema.Array(AdminSubmissionSchema)),
  materials: (q?: string) => fetchDecoded(`/admin/materials${qs(q)}`, Schema.Array(AdminMaterialSchema)),
  audit: () => fetchDecoded("/admin/audit", Schema.Array(AdminAuditEntrySchema))
}
