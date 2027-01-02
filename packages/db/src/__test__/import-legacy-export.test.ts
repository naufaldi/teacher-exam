import Database from "better-sqlite3"
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { expect, test } from "vitest"
import { importLegacyExport } from "../import-legacy-export.js"

const journal = JSON.parse(readFileSync(resolve(process.cwd(), "src/migrations/meta/_journal.json"), "utf8"))
const tables = ("account classes document_chunks exam_sessions exam_templates exams generation_jobs ingest_jobs " +
  "pdf_uploads questions rate_limit_counters session session_results session_students students user verification")
  .split(" ")

type Line = Record<string, unknown>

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
const resultRow = {
  id: "r-1",
  session_student_id: "ss-1",
  session_id: "s-1",
  exam_id: examRow.id,
  student_name: "Budi",
  score: 50,
  correct_count: 1,
  total_count: 2
}

function columnsOf(sample: Line): Record<string, string> {
  const typeOf = (column: string, value: unknown) => {
    if (column.endsWith("_at")) return "timestamp with time zone"
    if (column.endsWith("_taught")) return "ARRAY"
    if (column === "difficulty") return "USER-DEFINED"
    if (typeof value === "boolean") return "boolean"
    if (typeof value === "number") return "integer"
    return typeof value === "object" ? "jsonb" : "text"
  }
  return Object.fromEntries(Object.entries(sample).map(([column, value]) => [column, typeOf(column, value)]))
}

const samples: Record<string, Line> = {
  user: userRow,
  exams: examRow,
  questions: questionRow,
  rate_limit_counters: counterRow,
  session_results: resultRow
}
const columns = (): Record<string, Record<string, string>> =>
  Object.fromEntries(tables.map((table) => [table, columnsOf(samples[table] ?? {})]))
const manifest = (declared = columns()): Line => ({ kind: "manifest", format: 1, columns: declared })

type Rows = Array<[string, Line]>
const goodRows: Rows = [
  ["user", userRow],
  ["exams", examRow],
  ["questions", questionRow],
  ["rate_limit_counters", counterRow]
]

/** A complete export of `rows`, counted as written unless `counts` overrides a table. */
function exportOf(rows: Rows = goodRows, counts: Record<string, number> = {}, declared = columns()): Array<Line> {
  const counted = Object.fromEntries(tables.map((table) => [table, rows.filter(([name]) => name === table).length]))
  return [
    manifest(declared),
    ...rows.map(([table, row]) => ({ kind: "row", table, row })),
    { kind: "counts", counts: { ...counted, ...counts } }
  ]
}

function setup(lines: Array<Line>) {
  const dir = mkdtempSync(join(tmpdir(), "teacher-exam-import-"))
  const exportPath = join(dir, "legacy-export.jsonl")
  writeFileSync(exportPath, lines.map((line) => JSON.stringify(line)).join("\n") + "\n")
  const dataDir = join(dir, "data")
  return {
    run: () => importLegacyExport(exportPath, join(dataDir, "teacher-exam.sqlite")),
    target: join(dataDir, "teacher-exam.sqlite"),
    leftovers: () => existsSync(dataDir) ? readdirSync(dataDir) : []
  }
}

test("copies every legacy record with converted types and refuses to overwrite the result", async () => {
  const { leftovers, run, target } = setup(exportOf())
  const report = await run()
  expect(report.counts).toMatchObject({ user: 1, exams: 1, questions: 1, rate_limit_counters: 1, session: 0 })
  expect(leftovers()).toEqual(["teacher-exam.sqlite"])

  const db = new Database(target, { readonly: true })
  const one = (sql: string) => db.prepare(sql).get()
  expect(one("SELECT * FROM user WHERE id = 'u-1'")).toMatchObject({
    name: "Bu Sari Ñandú 😀",
    email_verified: 1,
    grades_taught: "[4,5]",
    subjects_taught: "[\"matematika\",\"bahasa_indonesia\"]",
    last_login_at: null,
    created_at: Date.UTC(2026, 2, 1, 1, 30, 0, 123),
    updated_at: Date.UTC(2026, 2, 2, 0, 0, 0, 0),
    locale: "id-ID"
  })
  expect(one("SELECT * FROM exams")).toMatchObject({
    id: examRow.id,
    user_id: "u-1",
    topics: "[\"Pecahan\",\"Desimal\"]",
    is_public: 0,
    exam_date: "2026-04-10",
    published_at: null,
    created_at: Date.UTC(2026, 2, 3, 1, 2, 3, 4)
  })
  const question = one("SELECT payload, exam_id FROM questions") as { payload: string; exam_id: string }
  expect(question.exam_id).toBe(examRow.id)
  expect(JSON.parse(question.payload)).toEqual(questionRow.payload)
  expect(one("SELECT hits FROM rate_limit_counters")).toEqual({ hits: "{\"login\":[1,2]}" })
  expect(one("SELECT count(*) AS n FROM __drizzle_migrations")).toEqual({ n: journal.entries.length })
  db.close()

  const before = readFileSync(target)
  await expect(run()).rejects.toThrow(/refusing to overwrite/)
  expect(readFileSync(target).equals(before)).toBe(true)
  expect(leftovers()).toEqual(["teacher-exam.sqlite"])
})

const withoutVerification = columns()
delete withoutVerification["verification"]

test.each<[string, Array<Line>, RegExp]>([
  ["an unknown legacy column", exportOf([], {}, { ...columns(), user: { legacy_flag: "boolean" } }), /legacy_flag/],
  ["a missing legacy table", exportOf([], {}, withoutVerification), /verification/],
  ["a truncated export without counts", exportOf().slice(0, -1), /incomplete/],
  ["a row count that differs from the source snapshot", exportOf(goodRows, { user: 2 }), /user/],
  ["an unparseable timestamp", exportOf([["user", { ...userRow, created_at: "yesterday" }]]), /user\.created_at/],
  ["a record pointing at a missing parent", exportOf([["user", userRow], ["questions", questionRow]]), /foreign key/],
  [
    "two results for the same student session",
    exportOf([["user", userRow], ["exams", examRow], ["session_results", resultRow], [
      "session_results",
      { ...resultRow, id: "r-2" }
    ]]),
    /session_results has more than one result for session student ss-1; resolve the duplicates in Postgres/
  ]
])("stops on %s and leaves no database behind", async (_, lines, error) => {
  const { leftovers, run } = setup(lines)
  await expect(run()).rejects.toThrow(error)
  expect(leftovers()).toEqual([])
})
