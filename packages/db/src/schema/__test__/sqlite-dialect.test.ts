import { getTableConfig } from "drizzle-orm/sqlite-core"
import { describe, expect, test } from "vitest"
import { documentChunks } from "../document-chunks.js"
import { exams } from "../exams.js"
import { questions } from "../questions.js"
import { rateLimitCounters } from "../rate-limit-counters.js"
import { user } from "../users.js"

describe("SQLite dialect schema", () => {
  test("exams table is a SQLite table with text primary key", () => {
    const config = getTableConfig(exams)
    expect(config.name).toBe("exams")
    expect(exams.id.columnType).toBe("SQLiteText")
    expect(exams.topics.columnType).toBe("SQLiteTextJson")
  })

  test("user teaching arrays are stored as JSON text", () => {
    expect(user.gradesTaught.columnType).toBe("SQLiteTextJson")
    expect(user.subjectsTaught.columnType).toBe("SQLiteTextJson")
    expect(user.emailVerified.columnType).toBe("SQLiteBoolean")
  })

  test("question payload is JSON text", () => {
    expect(questions.payload.columnType).toBe("SQLiteTextJson")
  })

  test("rate limit hits are JSON text", () => {
    expect(rateLimitCounters.hits.columnType).toBe("SQLiteTextJson")
  })

  test("document chunk embeddings are JSON text", () => {
    expect(documentChunks.embedding.columnType).toBe("SQLiteTextJson")
  })
})
