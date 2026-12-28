import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { CurrentUser } from "../middleware/auth"
import { ClassService } from "../services/class-service"
import { databaseError, notFound } from "./http-errors"

export const ClassesLive = HttpApiBuilder.group(TeacherExamApi, "classes", (handlers) =>
  handlers
    .handle("listClasses", ({ urlParams }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* ClassService
        return yield* service.list(userId, urlParams.withStudents === true)
      }))
    .handle("createClass", ({ payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* ClassService
        return yield* service.create(userId, payload)
      }).pipe(
        Effect.catchTag("ClassSaveError", (e) => databaseError(`Class save failed: ${String(e.cause)}`))
      ))
    .handle("updateClass", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* ClassService
        return yield* service.update(userId, path.id, payload)
      }).pipe(Effect.catchTag("ClassNotFoundError", (e) => notFound(`Class ${e.id} not found`))))
    .handle("deleteClass", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* ClassService
        yield* service.remove(userId, path.id)
      }).pipe(Effect.catchTag("ClassNotFoundError", (e) => notFound(`Class ${e.id} not found`))))
    .handle("listStudents", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* ClassService
        return yield* service.listStudents(userId, path.id)
      }).pipe(Effect.catchTag("ClassNotFoundError", (e) => notFound(`Class ${e.id} not found`))))
    .handle("bulkCreateStudents", ({ path, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* ClassService
        return yield* service.bulkCreateStudents(userId, path.id, payload)
      }).pipe(Effect.catchTag("ClassNotFoundError", (e) => notFound(`Class ${e.id} not found`))))
    .handle("removeStudent", ({ path }) =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const service = yield* ClassService
        yield* service.removeStudent(userId, path.id, path.studentId)
      }).pipe(
        Effect.catchTags({
          ClassNotFoundError: (e) => notFound(`Class ${e.id} not found`),
          StudentNotFoundError: (e) => notFound(`Student ${e.id} not found`)
        })
      )))
