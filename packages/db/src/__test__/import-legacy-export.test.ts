import Database from "better-sqlite3"
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { importLegacyExport } from "../import-legacy-export.js"

const shippedMigrationCount = (JSON.parse(
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../migrations/meta/_journal.json"), "utf8")
) as { entries: Array<unknown> }).entries.length

const tables = [
  "account",
  "classes",
  "document_chunks",
  "exam_sessions",
  "exam_templates",
  "exams",
  "generation_jobs",
  "ingest_jobs",
  "pdf_uploads",
  "questions",
  "rate_limit_counters",
  "session",
  "session_results",
  "session_students",
  "students",
  "user",
  "verification"
]

const tz = "timestamp with time zone"

type Line = Record<string, unknown>

const userColumns: Record<string, string> = {
  id: "text",
  name: "text",
  email: "text",
  email_verified: "boolean",
  username: "text",
  grades_taught: "ARRAY",
  subjects_taught: "ARRAY",
  last_login_at: tz,
  created_at: tz,
  updated_at: tz
}

function manifest(overrides: Record<string, Record<string, string>> = {}): Line {
  const columns: Record<string, Record<string, string>> = Object.fromEntries(tables.map((name) => [name, {}]))
  columns["user"] = userColumns
  columns["exams"] = {
    id: "uuid",
    user_id: "text",
    title: "text",
    grade: "integer",
    difficulty: "USER-DEFINED",
    topics: "jsonb",
    is_public: "boolean",
    public_share_slug: "text",
    exam_date: "text",
    published_at: tz,
    created_at: tz,
    updated_at: tz
  }
  columns["questions"] = {
    id: "uuid",
    exam_id: "uuid",
    number: "integer",
    text: "text",
    payload: "jsonb",
    created_at: tz
  }
  columns["rate_limit_counters"] = { bucket_key: "text", hits: "jsonb", updated_at: tz }
  return { kind: "manifest", format: 1, columns: { ...columns, ...overrides } }
}

const userRow = {
  id: "u-1",
  name: "Bu Sari Ñandú 😀",
  email: "sari@example.test",
  email_verified: true,
  username: "sari",
  grades_taught: [4, 5],
  subjects_taught: ["matematika", "bahasa_indonesia"],
  last_login_at: null,
  created_at: "2026-03-01T08:30:00.123456+07:00",
  updated_at: "2026-03-02T00:00:00"
}

const examRow = {
  id: "11111111-1111-4111-8111-111111111111",
  user_id: "u-1",
  title: "Ulangan Pecahan",
  grade: 5,
  difficulty: "sedang",
  topics: ["Pecahan", "Desimal"],
  is_public: false,
  public_share_slug: "ulangan-pecahan",
  exam_date: "2026-04-10",
  published_at: null,
  created_at: "2026-03-03T01:02:03.004+00:00",
  updated_at: "2026-03-03T01:02:03.004+00:00"
}

const questionRow = {
  id: "22222222-2222-4222-8222-222222222222",
  exam_id: examRow.id,
  number: 1,
  text: "Berapa 1/2 + 1/4?",
  payload: { kind: "mcq", options: ["3/4", "2/6"], note: "line\nbreak" },
  created_at: "2026-03-03T01:02:04+00:00"
}

const counterRow = { bucket_key: "ip:203.0.113.9", hits: { login: [1, 2] }, updated_at: "2026-03-04T00:00:00Z" }

function row(table: string, value: Line): Line {
  return { kind: "row", table, row: value }
}

function counts(overrides: Record<string, number> = {}): Line {
  const base: Record<string, number> = Object.fromEntries(tables.map((name) => [name, 0]))
  return { kind: "counts", counts: { ...base, user: 1, exams: 1, questions: 1, rate_limit_counters: 1, ...overrides } }
}

function goodLines(): Array<Line> {
  return [
    manifest(),
    row("user", userRow),
    row("exams", examRow),
    row("questions", questionRow),
    row("rate_limit_counters", counterRow),
    counts()
  ]
}

function setup(lines: Array<Line>): { dir: string; exportPath: string; target: string } {
  const dir = mkdtempSync(join(tmpdir(), "teacher-exam-import-"))
  const exportPath = join(dir, "legacy-export.jsonl")
  writeFileSync(exportPath, lines.map((line) => JSON.stringify(line)).join("\n") + "\n")
  return { dir, exportPath, target: join(dir, "data", "teacher-exam.sqlite") }
}

function leftovers(target: string): Array<string> {
  const dataDir = join(target, "..")
  return existsSync(dataDir) ? readdirSync(dataDir) : []
}

describe("importLegacyExport", () => {
  test("copies every legacy record into a new SQLite file with converted types", async () => {
    const { exportPath, target } = setup(goodLines())

    const report = await importLegacyExport(exportPath, target)

    expect(report.counts).toMatchObject({ user: 1, exams: 1, questions: 1, rate_limit_counters: 1, session: 0 })
    expect(leftovers(target)).toEqual(["teacher-exam.sqlite"])

    const db = new Database(target, { readonly: true })
    expect(db.prepare("SELECT * FROM user WHERE id = 'u-1'").get()).toMatchObject({
      name: "Bu Sari Ñandú 😀",
      email_verified: 1,
      grades_taught: "[4,5]",
      subjects_taught: "[\"matematika\",\"bahasa_indonesia\"]",
      last_login_at: null,
      created_at: Date.UTC(2026, 2, 1, 1, 30, 0, 123),
      updated_at: Date.UTC(2026, 2, 2, 0, 0, 0, 0),
      locale: "id-ID"
    })
    expect(db.prepare("SELECT * FROM exams").get()).toMatchObject({
      id: examRow.id,
      user_id: "u-1",
      topics: "[\"Pecahan\",\"Desimal\"]",
      is_public: 0,
      exam_date: "2026-04-10",
      published_at: null,
      created_at: Date.UTC(2026, 2, 3, 1, 2, 3, 4)
    })
    const question = db.prepare("SELECT payload, exam_id FROM questions").get() as { payload: string; exam_id: string }
    expect(question.exam_id).toBe(examRow.id)
    expect(JSON.parse(question.payload)).toEqual({ kind: "mcq", options: ["3/4", "2/6"], note: "line\nbreak" })
    expect(db.prepare("SELECT hits FROM rate_limit_counters").get()).toEqual({ hits: "{\"login\":[1,2]}" })
    expect(db.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: shippedMigrationCount })
    db.close()
  })

  test("refuses to overwrite an existing database file", async () => {
    const { exportPath, target } = setup(goodLines())
    await importLegacyExport(exportPath, target)
    const before = readFileSync(target)

    await expect(importLegacyExport(exportPath, target)).rejects.toThrow(/refusing to overwrite/)

    expect(readFileSync(target).equals(before)).toBe(true)
    expect(leftovers(target)).toEqual(["teacher-exam.sqlite"])
  })

  test.each([
    {
      name: "an unknown legacy column",
      lines: () => [
        manifest({ user: { ...userColumns, legacy_flag: "boolean" } }),
        counts()
      ],
      error: /legacy_flag/
    },
    {
      name: "a missing legacy table",
      lines: () => {
        const head = manifest()
        const columns = { ...(head["columns"] as Record<string, unknown>) }
        delete columns["verification"]
        return [{ ...head, columns }, counts()]
      },
      error: /verification/
    },
    {
      name: "a truncated export without counts",
      lines: () => goodLines().slice(0, -1),
      error: /incomplete/
    },
    {
      name: "a row count that differs from the source snapshot",
      lines: () => [...goodLines().slice(0, -1), counts({ user: 2 })],
      error: /user/
    },
    {
      name: "an unparseable timestamp",
      lines: () => [
        manifest(),
        row("user", { ...userRow, created_at: "yesterday" }),
        counts({ exams: 0, questions: 0, rate_limit_counters: 0 })
      ],
      error: /user\.created_at/
    },
    {
      name: "a record pointing at a missing parent",
      lines: () => [
        manifest(),
        row("user", userRow),
        row("questions", questionRow),
        counts({ exams: 0, rate_limit_counters: 0 })
      ],
      error: /foreign key/
    },
    {
      name: "two results for the same student session",
      lines: () => {
        const resultColumns = {
          id: "uuid",
          session_student_id: "uuid",
          session_id: "uuid",
          exam_id: "uuid",
          student_name: "text",
          score: "integer",
          correct_count: "integer",
          total_count: "integer"
        }
        const result = (id: string, score: number) =>
          row("session_results", {
            id,
            session_student_id: "ss-1",
            session_id: "s-1",
            exam_id: examRow.id,
            student_name: "Budi",
            score,
            correct_count: 1,
            total_count: 2
          })
        return [
          manifest({ session_results: resultColumns }),
          row("user", userRow),
          row("exams", examRow),
          result("r-1", 50),
          result("r-2", 50),
          counts({ questions: 0, rate_limit_counters: 0, session_results: 2 })
        ]
      },
      error: /session_results has more than one result for session student ss-1; resolve the duplicates in Postgres/
    }
  ])("stops on $name and leaves no database behind", async ({ error, lines }) => {
    const { exportPath, target } = setup(lines())

    await expect(importLegacyExport(exportPath, target)).rejects.toThrow(error)

    expect(existsSync(target)).toBe(false)
    expect(leftovers(target)).toEqual([])
  })
})
