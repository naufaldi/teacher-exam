import {
  AdminAuditEntrySchema,
  AdminClassSchema,
  type AdminCorrectGradeInput,
  AdminExamDetailSchema,
  AdminExamSchema,
  AdminMaterialSchema,
  AdminOverviewSchema,
  AdminPageSchema,
  type AdminRescheduleSessionInput,
  AdminSessionSchema,
  type AdminStudentInput,
  AdminSubmissionSchema,
  AdminTemplateSchema,
  type AdminUpdateClassInput,
  type AdminUpdateExamInput,
  type AdminUpdateQuestionInput,
  type AdminUpdateTeacherInput,
  type AdminUpdateTemplateInput,
  AdminUserSchema,
  type AdminVersionedConfirmInput
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { apiFetchEither, fetchDecoded } from "./core.js"

const qs = (q?: string, offset?: number) => {
  const params = new URLSearchParams()
  if (q !== undefined && q.trim().length > 0) params.set("q", q.trim())
  if (offset !== undefined && offset > 0) params.set("offset", String(offset))
  const query = params.toString()
  return query.length > 0 ? `?${query}` : ""
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) })
const confirmBody = (confirm: string): RequestInit => post({ confirm })
const enc = encodeURIComponent

export const adminApi = {
  overview: () => fetchDecoded("/admin/overview", AdminOverviewSchema),
  users: (q?: string, offset?: number) =>
    fetchDecoded(`/admin/users${qs(q, offset)}`, AdminPageSchema(AdminUserSchema)),
  updateUser: (id: string, input: AdminUpdateTeacherInput) =>
    apiFetchEither<void>(`/admin/users/${enc(id)}/update`, post(input)),
  deleteUser: (id: string, confirm: string) =>
    apiFetchEither<void>(`/admin/users/${enc(id)}/delete`, confirmBody(confirm)),
  exams: (q?: string, offset?: number) =>
    fetchDecoded(`/admin/exams${qs(q, offset)}`, AdminPageSchema(AdminExamSchema)),
  exam: (id: string) => fetchDecoded(`/admin/exams/${enc(id)}`, AdminExamDetailSchema),
  updateExam: (id: string, input: AdminUpdateExamInput) =>
    apiFetchEither<void>(`/admin/exams/${enc(id)}/update`, post(input)),
  updateQuestion: (id: string, input: AdminUpdateQuestionInput) =>
    apiFetchEither<void>(`/admin/questions/${enc(id)}/update`, post(input)),
  setExamVisibility: (id: string, isPublic: boolean) =>
    fetchDecoded(`/admin/exams/${enc(id)}/visibility`, AdminExamSchema, post({ isPublic })),
  deleteExam: (id: string, confirm: string) =>
    apiFetchEither<void>(`/admin/exams/${enc(id)}/delete`, confirmBody(confirm)),
  classes: (q?: string, offset?: number) =>
    fetchDecoded(`/admin/classes${qs(q, offset)}`, AdminPageSchema(AdminClassSchema)),
  updateClass: (id: string, input: AdminUpdateClassInput) =>
    apiFetchEither<void>(`/admin/classes/${enc(id)}/update`, post(input)),
  addStudent: (classId: string, input: AdminStudentInput) =>
    apiFetchEither<void>(`/admin/classes/${enc(classId)}/students`, post(input)),
  updateStudent: (classId: string, studentId: string, input: AdminStudentInput) =>
    apiFetchEither<void>(`/admin/classes/${enc(classId)}/students/${enc(studentId)}/update`, post(input)),
  removeStudent: (classId: string, studentId: string, input: AdminVersionedConfirmInput) =>
    apiFetchEither<void>(`/admin/classes/${enc(classId)}/students/${enc(studentId)}/delete`, post(input)),
  deleteClass: (id: string, confirm: string) =>
    apiFetchEither<void>(`/admin/classes/${enc(id)}/delete`, confirmBody(confirm)),
  sessions: (q?: string, offset?: number) =>
    fetchDecoded(`/admin/sessions${qs(q, offset)}`, AdminPageSchema(AdminSessionSchema)),
  rescheduleSession: (id: string, input: AdminRescheduleSessionInput) =>
    apiFetchEither<void>(`/admin/sessions/${enc(id)}/reschedule`, post(input)),
  closeSession: (id: string) => apiFetchEither<void>(`/admin/sessions/${enc(id)}/close`, { method: "POST" }),
  submissions: (id: string) =>
    fetchDecoded(`/admin/sessions/${enc(id)}/submissions`, Schema.Array(AdminSubmissionSchema)),
  correctGrade: (resultId: string, input: AdminCorrectGradeInput) =>
    apiFetchEither<void>(`/admin/results/${enc(resultId)}/correct`, post(input)),
  materials: (q?: string, offset?: number) =>
    fetchDecoded(`/admin/materials${qs(q, offset)}`, AdminPageSchema(AdminMaterialSchema)),
  deleteMaterial: (id: string, confirm: string) =>
    apiFetchEither<void>(`/admin/materials/${enc(id)}/delete`, confirmBody(confirm)),
  templates: (q?: string, offset?: number) =>
    fetchDecoded(`/admin/templates${qs(q, offset)}`, AdminPageSchema(AdminTemplateSchema)),
  updateTemplate: (id: string, input: AdminUpdateTemplateInput) =>
    apiFetchEither<void>(`/admin/templates/${enc(id)}/update`, post(input)),
  deleteTemplate: (id: string, input: AdminVersionedConfirmInput) =>
    apiFetchEither<void>(`/admin/templates/${enc(id)}/delete`, post(input)),
  audit: (offset?: number) =>
    fetchDecoded(`/admin/audit${qs(undefined, offset)}`, AdminPageSchema(AdminAuditEntrySchema))
}
