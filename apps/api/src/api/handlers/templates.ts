import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { examTemplates } from "@teacher-exam/db"
import type { ExamTemplate, TemplateApplyResponse, TemplateConfig } from "@teacher-exam/shared"
import { and, desc, eq, sql } from "drizzle-orm"
import { Effect } from "effect"
import { fetchExamGenerateConfig } from "../../lib/exam-generate-config"
import { TeacherExamApi } from "../definition"
import { runDb } from "../lib/db-effect"
import { findOne, userContext, writeOne } from "../lib/route-kit"

const toExamTemplate = (row: typeof examTemplates.$inferSelect) =>
  ({ ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() }) as ExamTemplate

const owned = (id: string, userId: string) => and(eq(examTemplates.id, id), eq(examTemplates.userId, userId))
const missing = (id: string) => `Template ${id} not found`

export const TemplatesLive = HttpApiBuilder.group(TeacherExamApi, "templates", (handlers) =>
  handlers
    .handle("listTemplates", () =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const rows = yield* runDb(
          db.select().from(examTemplates).where(eq(examTemplates.userId, userId))
            .orderBy(desc(examTemplates.createdAt))
        )
        return rows.map((row) => toExamTemplate(row))
      }))
    .handle("createTemplate", ({ payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const now = new Date()
        return toExamTemplate(
          yield* writeOne(
            db.insert(examTemplates).values({
              id: crypto.randomUUID(),
              userId,
              name: payload.name,
              description: payload.description ?? null,
              config: payload.config,
              usageCount: 0,
              createdAt: now,
              updatedAt: now
            }).returning(),
            "Template save failed: No row returned"
          )
        )
      }))
    .handle("updateTemplate", ({ path, payload }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        return toExamTemplate(
          yield* findOne(
            db.update(examTemplates).set({ ...payload, updatedAt: new Date() }).where(owned(path.id, userId))
              .returning(),
            missing(path.id)
          )
        )
      }))
    .handle("deleteTemplate", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        yield* findOne(
          db.delete(examTemplates).where(owned(path.id, userId)).returning({ id: examTemplates.id }),
          missing(path.id)
        )
      }))
    .handle("applyTemplate", ({ path }) =>
      Effect.gen(function*() {
        const { db, userId } = yield* userContext
        const row = yield* findOne(
          db.update(examTemplates).set({ usageCount: sql`${examTemplates.usageCount} + 1` })
            .where(owned(path.id, userId)).returning(),
          missing(path.id)
        )
        return { ...(row.config as TemplateConfig), templateId: row.id } as TemplateApplyResponse
      }))
    .handle("getExamGenerateConfig", ({ path }) => fetchExamGenerateConfig(path.id)))
