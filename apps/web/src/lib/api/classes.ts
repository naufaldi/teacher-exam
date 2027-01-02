import {
  ClassSchema,
  ClassWithStudentsSchema,
  type CreateClassInput,
  StudentSchema,
  type UpdateClassInput
} from "@teacher-exam/shared"
import { Schema } from "effect"
import { apiFetchEither, fetchDecoded, jsonBody } from "./core.js"

export const classesApi = {
  list: (
    withStudents = false
  ) => {
    const qs = withStudents ? "?withStudents=true" : ""
    return fetchDecoded(`/classes${qs}`, Schema.Array(Schema.Union(ClassWithStudentsSchema, ClassSchema)))
  },
  create: (input: CreateClassInput) => fetchDecoded("/classes", ClassSchema, jsonBody("POST", input)),
  update: (id: string, body: UpdateClassInput) => fetchDecoded(`/classes/${id}`, ClassSchema, jsonBody("PATCH", body)),
  remove: (id: string) => apiFetchEither<void>(`/classes/${id}`, { method: "DELETE" }),
  students: {
    list: (classId: string) => fetchDecoded(`/classes/${classId}/students`, Schema.Array(StudentSchema)),
    bulkCreate: (classId: string, input: { students: ReadonlyArray<{ name: string; identifier?: string }> }) =>
      fetchDecoded(`/classes/${classId}/students`, Schema.Array(StudentSchema), jsonBody("POST", input)),
    remove: (classId: string, studentId: string) =>
      apiFetchEither<void>(`/classes/${classId}/students/${studentId}`, { method: "DELETE" })
  }
}
