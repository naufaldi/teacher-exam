import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { classes, students } from "@teacher-exam/db"
import type { ClassEntity, StudentEntity } from "@teacher-exam/shared"
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm"
import { Effect } from "effect"
import { TeacherExamApi } from "../definition"
import { runDb } from "../lib/db-effect"
import { findOne, userContext, writeOne } from "../lib/route-kit"
import { batches, writeBatch } from "../lib/write-batch"
import type { AppDb } from "../services/db"

function toClass({ createdAt, grade, subject, updatedAt, ...row }: typeof classes.$inferSelect): ClassEntity {
  return {
    ...row,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    ...(grade !== null ? { grade } : {}),
    ...(subject !== null ? { subject } : {})
  } as ClassEntity
}

const toStudent = (row: typeof students.$inferSelect) =>
  ({ ...row, createdAt: row.createdAt.toISOString() }) as StudentEntity

const owned = (id: string, userId: string) => and(eq(classes.id, id), eq(classes.userId, userId))
const missing = (id: string) => `Class ${id} not found`
const requireOwned = (db: AppDb, id: string, userId: string) =>
  findOne(db.select({ id: classes.id }).from(classes).where(owned(id, userId)), missing(id))
const rosterChanged = (db: AppDb, id: string) =>
  db.update(classes).set({ updatedAt: sql`max(${classes.updatedAt} + 1, ${Date.now()})` }).where(eq(classes.id, id))

export const ClassesLive = HttpApiBuilder.group(TeacherExamApi, "classes", (handlers) =>
  handlers
    .handle("listClasses", ({ urlParams }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const rows = yield* runDb(
          db.select().from(classes).where(eq(classes.userId, userId)).orderBy(desc(classes.createdAt))
        )
        const list = rows.map((row) => toClass(row))
        if (urlParams.withStudents !== true || rows.length === 0) return list
        const roster = (yield* runDb(
          db.select().from(students).where(inArray(students.classId, rows.map((row) => row.id)))
            .orderBy(asc(students.name))
        )).map((row) => toStudent(row))
        return list.map((cls) => ({ ...cls, students: roster.filter((student) => student.classId === cls.id) }))
      }))
    .handle("createClass", ({ payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const now = new Date()
        return toClass(
          yield* writeOne(
            db.insert(classes).values({ ...payload, id: crypto.randomUUID(), userId, createdAt: now, updatedAt: now })
              .returning(),
            "Class save failed: No row returned"
          )
        )
      }))
    .handle("updateClass", ({ path, payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        return toClass(
          yield* findOne(
            db.update(classes).set({ ...payload, updatedAt: new Date() }).where(owned(path.id, userId)).returning(),
            missing(path.id)
          )
        )
      }))
    .handle("deleteClass", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* findOne(
          db.delete(classes).where(owned(path.id, userId)).returning({ id: classes.id }),
          missing(path.id)
        )
      }))
    .handle("listStudents", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* requireOwned(db, path.id, userId)
        const rows = yield* runDb(
          db.select().from(students).where(eq(students.classId, path.id)).orderBy(asc(students.name))
        )
        return rows.map((row) => toStudent(row))
      }))
    .handle("bulkCreateStudents", ({ path, payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* requireOwned(db, path.id, userId)
        const createdAt = new Date()
        const rows = payload.students.map((student) => ({
          id: crypto.randomUUID(),
          classId: path.id,
          name: student.name,
          identifier: student.identifier ?? null,
          createdAt
        }))
        yield* writeBatch([
          ...batches(db, rows, 5).map((chunk) => db.insert(students).values(chunk)),
          rosterChanged(db, path.id)
        ])
        return rows.map((row) => toStudent(row))
      }))
    .handle("removeStudent", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* requireOwned(db, path.id, userId)
        const where = and(eq(students.id, path.studentId), eq(students.classId, path.id))
        yield* findOne(
          db.select({ id: students.id }).from(students).where(where),
          `Student ${path.studentId} not found`
        )
        yield* writeBatch([db.delete(students).where(where), rosterChanged(db, path.id)])
      })))
