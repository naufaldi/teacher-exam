import Database from "better-sqlite3"
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../apply-sqlite-migrations.js"

const shippedMigrations = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations")

interface JournalEntry {
  readonly tag: string
}

function foldersBeforeSessionCodeUnique(root: string): string {
  const journal = JSON.parse(readFileSync(join(shippedMigrations, "meta", "_journal.json"), "utf8")) as {
    entries: Array<JournalEntry>
  }
  const cut = journal.entries.findIndex((entry) => entry.tag.includes("session_code_unique"))
  expect(cut).toBeGreaterThan(0)
  const entries = journal.entries.slice(0, cut)
  const folder = join(root, "before-unique")
  mkdirSync(join(folder, "meta"), { recursive: true })
  for (const entry of entries) {
    copyFileSync(join(shippedMigrations, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  }
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  return folder
}

function seedSessions(dbPath: string, codes: Array<[string, string]>): void {
  const db = new Database(dbPath)
  db.pragma("foreign_keys = ON")
  db.prepare("INSERT INTO user (id, name, email, username) VALUES ('u-1', 'Bu Sari', 'sari@example.test', 'sari')")
    .run()
  db.prepare("INSERT INTO user (id, name, email, username) VALUES ('u-2', 'Pak Budi', 'budi@example.test', 'budi')")
    .run()
  db.prepare("INSERT INTO classes (id, user_id, name) VALUES ('c-1', 'u-1', '5A'), ('c-2', 'u-2', '6B')").run()
  db.prepare(
    "INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('e-1', 'u-1', 'UH', 5, 'sedang', 'final'), ('e-2', 'u-2', 'PTS', 6, 'sedang', 'final')"
  ).run()
  const insert = db.prepare(
    "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status) VALUES (?, ?, ?, ?, 1, 2, 'open')"
  )
  for (const [id, code] of codes) {
    const owner = id.endsWith("2") ? "2" : "1"
    insert.run(id, `e-${owner}`, `c-${owner}`, code)
  }
  db.close()
}

function freshDb(): { root: string; dbPath: string } {
  const root = mkdtempSync(join(tmpdir(), "teacher-exam-session-code-"))
  return { root, dbPath: join(root, "sessions.sqlite") }
}

describe("migration journal order", () => {
  test("lists every migration after the one before it, so the SQLite migrator never skips one", () => {
    const journal = JSON.parse(readFileSync(join(shippedMigrations, "meta", "_journal.json"), "utf8")) as {
      entries: Array<{ tag: string; when: number }>
    }
    const outOfOrder = journal.entries.filter((entry, i) => i > 0 && entry.when <= journal.entries[i - 1]!.when)
    expect(outOfOrder).toEqual([])
    const tags = journal.entries.map((entry) => entry.tag)
    const generationIndexes = tags.indexOf("0003_generation_indexes")
    expect(generationIndexes).toBeGreaterThanOrEqual(0)
    expect(tags.slice(generationIndexes, generationIndexes + 2)).toEqual([
      "0003_generation_indexes",
      "0004_session_code_unique_and_query_indexes"
    ])
  })
})

describe("exam_sessions.session_code uniqueness migration", () => {
  test("stops on sessions that already share a code and leaves every record in place", async () => {
    const { dbPath, root } = freshDb()
    const folder = foldersBeforeSessionCodeUnique(root)
    await applySqliteMigrations(dbPath, { migrationsFolder: folder })
    seedSessions(dbPath, [["s-1", "ABC123"], ["s-2", "ABC123"], ["s-3", "XYZ789"]])
    const appliedBefore = readdirSync(folder).filter((name) => name.endsWith(".sql")).length

    const failure = await applySqliteMigrations(dbPath).then(() => undefined, (error: unknown) => error)
    expect(String((failure as { cause?: unknown } | undefined)?.cause)).toMatch(
      /UNIQUE constraint failed: exam_sessions\.session_code/
    )

    const db = new Database(dbPath, { readonly: true })
    const rows = db.prepare("SELECT id, session_code AS code FROM exam_sessions ORDER BY id").all()
    const applied = db.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()
    const indexes = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'exam_sessions' AND name LIKE '%session_code%'"
    ).all()
    db.close()
    expect(rows).toEqual([{ id: "s-1", code: "ABC123" }, { id: "s-2", code: "ABC123" }, { id: "s-3", code: "XYZ789" }])
    expect(applied).toEqual({ n: appliedBefore })
    expect(indexes).toEqual([{ name: "exam_sessions_session_code_idx" }])
  })

  test("upgrades distinct codes in place and then rejects a second session with a taken code", async () => {
    const { dbPath, root } = freshDb()
    await applySqliteMigrations(dbPath, { migrationsFolder: foldersBeforeSessionCodeUnique(root) })
    seedSessions(dbPath, [["s-1", "ABC123"], ["s-3", "XYZ789"]])

    await applySqliteMigrations(dbPath)

    const db = new Database(dbPath)
    db.pragma("foreign_keys = ON")
    expect(() =>
      db.prepare(
        "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at) VALUES ('s-2', 'e-2', 'c-2', 'ABC123', 1, 2)"
      ).run()
    ).toThrow(/UNIQUE constraint failed: exam_sessions\.session_code/)
    const rows = db.prepare("SELECT id FROM exam_sessions ORDER BY id").all()
    const indexes = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'exam_sessions' AND name LIKE '%session_code%'"
    ).all()
    db.close()
    expect(rows).toEqual([{ id: "s-1" }, { id: "s-3" }])
    expect(indexes).toEqual([{ name: "exam_sessions_session_code_unique" }])
  })
})

function plan(db: Database.Database, sql: string): string {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>
  return rows.map((row) => row.detail).join("\n")
}

describe("query plans on a fresh schema", () => {
  test("serve the teacher exam list, ingest queue and foreign-key lookups from an index", async () => {
    const { dbPath } = freshDb()
    await applySqliteMigrations(dbPath)
    const db = new Database(dbPath, { readonly: true })
    const plans = {
      teacherExams: plan(db, "SELECT * FROM exams WHERE user_id = 'u-1' ORDER BY created_at DESC"),
      publicBank: plan(
        db,
        "SELECT * FROM exams WHERE status = 'final' AND is_public = 1 AND banked_at IS NOT NULL ORDER BY banked_at DESC LIMIT 20"
      ),
      examsByUpload: plan(db, "SELECT id FROM exams WHERE pdf_upload_id = 'p-1'"),
      ingestQueue: plan(
        db,
        "SELECT * FROM ingest_jobs WHERE status = 'queued' OR (status = 'running' AND started_at < 5) ORDER BY created_at LIMIT 3"
      ),
      ingestByUpload: plan(db, "SELECT id FROM ingest_jobs WHERE pdf_upload_id = 'p-1'"),
      uploadsByTeacher: plan(db, "SELECT id FROM pdf_uploads WHERE user_id = 'u-1' AND deleted_at IS NULL"),
      attemptsByStudent: plan(db, "SELECT id FROM session_students WHERE student_id = 'st-1'"),
      auditByActor: plan(db, "SELECT id FROM admin_audit_log WHERE actor_user_id = 'u-1'"),
      sessionByCode: plan(db, "SELECT * FROM exam_sessions WHERE session_code = 'ABC123' LIMIT 1")
    }
    db.close()

    expect(plans.teacherExams).toContain("USING INDEX exams_user_id_created_at_idx")
    expect(plans.teacherExams).not.toContain("TEMP B-TREE")
    expect(plans.publicBank).toContain("USING INDEX exams_is_public_banked_at_idx")
    expect(plans.publicBank).not.toContain("TEMP B-TREE")
    expect(plans.examsByUpload).toMatch(/USING (COVERING )?INDEX exams_pdf_upload_id_idx/)
    expect(plans.ingestQueue).toContain("ingest_jobs_status_created_at_idx")
    expect(plans.ingestQueue).not.toMatch(/SCAN ingest_jobs$/m)
    expect(plans.ingestByUpload).toMatch(/USING (COVERING )?INDEX ingest_jobs_pdf_upload_id_idx/)
    expect(plans.uploadsByTeacher).toContain("USING INDEX pdf_uploads_user_id_idx")
    expect(plans.attemptsByStudent).toMatch(/USING (COVERING )?INDEX session_students_student_id_idx/)
    expect(plans.auditByActor).toMatch(/USING (COVERING )?INDEX admin_audit_log_actor_user_id_idx/)
    expect(plans.sessionByCode).toContain("USING INDEX exam_sessions_session_code_unique")
  })
})
