import Database from "better-sqlite3"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeEach, describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"
import { assertEmptyTarget, assertSameCounts, buildD1LoadPlan, renderD1LoadSql } from "../d1-load.js"

let dir: string

async function migrated(name: string): Promise<string> {
  const path = join(dir, name)
  await applySqliteMigrations(path)
  return path
}

async function seededSource(): Promise<string> {
  const path = await migrated("verified.sqlite")
  const db = new Database(path)
  db.prepare(
    "INSERT INTO user (id, name, email, email_verified, username, grades_taught, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run("u-1", "Bu Sari O'Neil Ñandú 😀", "sari@example.test", 1, "sari", "[4,5]", 1772328600123, 1772409600000)
  db.prepare(
    "INSERT INTO exams (id, user_id, title, grade, difficulty, topics, is_public, exam_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    "e-1",
    "u-1",
    "Ulangan \"Pecahan\"\nBab 2",
    5,
    "sedang",
    "[\"Pecahan\"]",
    0,
    "2026-04-10",
    1772500923004,
    1772500923004
  )
  db.prepare(
    "INSERT INTO classes (id, user_id, name, grade, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run("c-1", "u-1", "5A", 5, 1772500923004, 1772500923004)
  db.close()
  return path
}

function rows(path: string, table: string): Array<unknown> {
  const db = new Database(path, { readonly: true })
  try {
    return db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all()
  } finally {
    db.close()
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teacher-exam-d1-load-"))
})

describe("D1 load from the verified SQLite file", () => {
  test("reproduces every row in an empty migrated database that enforces foreign keys", async () => {
    const source = await seededSource()
    const target = await migrated("target.sqlite")

    const plan = buildD1LoadPlan(source)
    const db = new Database(target)
    db.pragma("foreign_keys = ON")
    db.exec(renderD1LoadSql(plan))
    db.close()

    expect(plan.counts).toMatchObject({ user: 1, exams: 1, classes: 1, questions: 0, session_results: 0 })
    expect(plan.counts).not.toHaveProperty("__drizzle_migrations")
    expect(rows(target, "user")).toEqual([
      expect.objectContaining({
        id: "u-1",
        name: "Bu Sari O'Neil Ñandú 😀",
        email_verified: 1,
        grades_taught: "[4,5]",
        created_at: 1772328600123
      })
    ])
    expect(rows(target, "exams")).toEqual([
      expect.objectContaining({ id: "e-1", user_id: "u-1", title: "Ulangan \"Pecahan\"\nBab 2", is_public: 0 })
    ])
    for (const table of Object.keys(plan.counts)) {
      expect(rows(target, table)).toEqual(rows(source, table))
    }
  })

  test("refuses a target that already holds rows", () => {
    expect(() => assertEmptyTarget({ user: 0, exams: 0 }, { user: 1, exams: 0 })).toThrow(
      "refusing to load into a D1 database that already holds data: user has 1 row(s)"
    )
  })

  test("refuses a target with an extra table that holds rows", () => {
    expect(() => assertEmptyTarget({ user: 0 }, { user: 0, admin_audit_log: 1 })).toThrow(
      "target D1 has tables the source lacks: admin_audit_log"
    )
  })

  test("refuses a target with an extra empty table", () => {
    expect(() => assertEmptyTarget({ user: 0 }, { user: 0, admin_audit_log: 0 })).toThrow(
      "target D1 has tables the source lacks: admin_audit_log"
    )
  })

  test("refuses a target that is missing a table", () => {
    expect(() => assertEmptyTarget({ user: 0, exams: 0 }, { user: 0 })).toThrow(
      "target D1 lacks tables: exams; apply the D1 migrations first"
    )
  })

  test("stops before writing when one row is larger than a D1 statement allows", async () => {
    const source = await seededSource()
    const db = new Database(source)
    db.prepare("UPDATE exams SET title = ? WHERE id = 'e-1'").run("x".repeat(120_000))
    db.close()

    expect(() => buildD1LoadPlan(source)).toThrow("exams row e-1 needs a")
  })

  test("reports a table whose loaded count differs from the source", () => {
    expect(() => assertSameCounts({ user: 2, exams: 1 }, { user: 1, exams: 1 })).toThrow(
      "user: source has 2 row(s), D1 has 1"
    )
  })
})
