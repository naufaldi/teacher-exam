import type {
  ClassEntity,
  ClassWithStudents,
  CreateClassInput,
  StudentEntity,
  UpdateClassInput
} from "@teacher-exam/shared"
import { ClassSchema, ClassWithStudentsSchema, StudentSchema } from "@teacher-exam/shared"
import type { Either } from "effect"
import { Schema } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { apiFetchEither, fetchDecoded } from "./core.js"

export const classesApi = {
  list: (
    withStudents = false
  ): Promise<Either.Either<ReadonlyArray<ClassEntity | ClassWithStudents>, ApiClientFailure>> => {
    const qs = withStudents ? "?withStudents=true" : ""
    return fetchDecoded(`/classes${qs}`, Schema.Array(Schema.Union(ClassWithStudentsSchema, ClassSchema)))
  },
  create: (
    input: CreateClassInput
  ): Promise<Either.Either<ClassEntity, ApiClientFailure>> =>
    fetchDecoded("/classes", ClassSchema, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  update: (
    id: string,
    body: UpdateClassInput
  ): Promise<Either.Either<ClassEntity, ApiClientFailure>> =>
    fetchDecoded(`/classes/${id}`, ClassSchema, {
      method: "PATCH",
      body: JSON.stringify(body)
    }),
  remove: (id: string) => apiFetchEither<void>(`/classes/${id}`, { method: "DELETE" }),
  students: {
    list: (
      classId: string
    ): Promise<Either.Either<ReadonlyArray<StudentEntity>, ApiClientFailure>> =>
      fetchDecoded(`/classes/${classId}/students`, Schema.Array(StudentSchema)),
    bulkCreate: (
      classId: string,
      input: { students: ReadonlyArray<{ name: string; identifier?: string }> }
    ): Promise<Either.Either<ReadonlyArray<StudentEntity>, ApiClientFailure>> =>
      fetchDecoded(`/classes/${classId}/students`, Schema.Array(StudentSchema), {
        method: "POST",
        body: JSON.stringify(input)
      }),
    remove: (classId: string, studentId: string) =>
      apiFetchEither<void>(`/classes/${classId}/students/${studentId}`, { method: "DELETE" })
  }
}
