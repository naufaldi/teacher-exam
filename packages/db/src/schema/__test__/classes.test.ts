import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { classes, students } from "../classes.js"

describe("classes table schema", () => {
  test("userId is notNull", () => {
    expect((classes.userId as { notNull: boolean }).notNull).toBe(true)
  })

  test("name is notNull", () => {
    expect((classes.name as { notNull: boolean }).notNull).toBe(true)
  })

  test("createdAt is notNull", () => {
    expect((classes.createdAt as { notNull: boolean }).notNull).toBe(true)
  })

  test("updatedAt is notNull", () => {
    expect((classes.updatedAt as { notNull: boolean }).notNull).toBe(true)
  })

  test("sheet default columns are nullable", () => {
    expect((classes.schoolName as { notNull: boolean }).notNull).toBe(false)
    expect((classes.academicYear as { notNull: boolean }).notNull).toBe(false)
    expect((classes.defaultExamType as { notNull: boolean }).notNull).toBe(false)
    expect((classes.defaultExamDate as { notNull: boolean }).notNull).toBe(false)
    expect((classes.defaultDurationMinutes as { notNull: boolean }).notNull).toBe(false)
    expect((classes.defaultInstructions as { notNull: boolean }).notNull).toBe(false)
    expect((classes.semester as { notNull: boolean }).notNull).toBe(false)
  })
})

describe("students table schema", () => {
  test("classId is notNull", () => {
    expect((students.classId as { notNull: boolean }).notNull).toBe(true)
  })

  test("name is notNull", () => {
    expect((students.name as { notNull: boolean }).notNull).toBe(true)
  })

  test("createdAt is notNull", () => {
    expect((students.createdAt as { notNull: boolean }).notNull).toBe(true)
  })
})

describe("classes + students SQLite migration", () => {
  const sql = readFileSync(
    join(process.cwd(), "src/migrations/0000_sqlite_baseline.sql"),
    "utf8"
  )

  test("creates classes table", () => {
    expect(sql).toContain("CREATE TABLE `classes`")
    expect(sql).toContain("`user_id` text NOT NULL")
    expect(sql).toContain("`name` text NOT NULL")
    expect(sql).toContain("`grade` integer")
  })

  test("creates students table", () => {
    expect(sql).toContain("CREATE TABLE `students`")
    expect(sql).toContain("`class_id` text NOT NULL")
    expect(sql).toContain("`name` text NOT NULL")
    expect(sql).toContain("`identifier` text")
  })

  test("creates the two indexes", () => {
    expect(sql).toContain("classes_user_id_idx")
    expect(sql).toContain("students_class_id_idx")
  })

  test("adds foreign key constraints", () => {
    expect(sql).toContain("FOREIGN KEY (`user_id`) REFERENCES `user`(`id`)")
    expect(sql).toContain("FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`)")
  })

  test("includes reusable worksheet metadata columns", () => {
    expect(sql).toContain("`school_name` text")
    expect(sql).toContain("`academic_year` text")
    expect(sql).toContain("`default_exam_type` text")
    expect(sql).toContain("`default_exam_date` text")
    expect(sql).toContain("`default_duration_minutes` integer")
    expect(sql).toContain("`default_instructions` text")
    expect(sql).toContain("`semester` text")
  })
})
