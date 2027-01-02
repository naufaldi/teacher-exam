import Database from "better-sqlite3"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../../apply-sqlite-migrations.js"

const owned = ["session", "account", "classes", "students", "exam_sessions", "session_students", "session_results"]
let root: string
let template: Buffer
let db: Database.Database

const ids = (table: string) => db.prepare(`SELECT id FROM ${table} ORDER BY id`).pluck().all()
const remaining = () => owned.filter((table) => ids(table).length > 0)

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "teacher-exam-constraints-"))
  const file = join(root, "db.sqlite")
  await applySqliteMigrations(file)
  const seed = new Database(file)
  seed.exec(`
    INSERT INTO user (id, name, email, username) VALUES ('u-1', 'Sari', 'sari@example.test', 'sari'),
      ('u-2', 'Budi', 'budi@example.test', 'budi');
    INSERT INTO session (id, expires_at, token, user_id) VALUES ('auth-1', 1, 'tok', 'u-1');
    INSERT INTO account (id, account_id, provider_id, user_id) VALUES ('acc-1', 'g-1', 'google', 'u-1');
    INSERT INTO classes (id, user_id, name) VALUES ('c-1', 'u-1', '5A');
    INSERT INTO students (id, class_id, name) VALUES ('st-1', 'c-1', 'Ani');
    INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('e-1', 'u-1', 'UH', 5, 'sedang', 'final');
    INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at)
      VALUES ('s-1', 'e-1', 'c-1', 'ABC123', 1, 2);
    INSERT INTO session_students (id, session_id, student_id, student_name, token)
      VALUES ('ss-1', 's-1', 'st-1', 'Ani', 't-1');
    INSERT INTO session_results (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count)
      VALUES ('r-1', 'ss-1', 's-1', 'e-1', 'Ani', 80, 8, 10);
  `)
  template = seed.serialize()
  seed.close()
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
beforeEach(() => {
  db = new Database(template)
  db.pragma("foreign_keys = ON")
})
afterEach(() => db.close())

describe("schema constraints", () => {
  test.each([
    ["user.email", "INSERT INTO user (id, name, email, username) VALUES ('u-3', 'X', 'sari@example.test', 'x')"],
    ["user.username", "INSERT INTO user (id, name, email, username) VALUES ('u-3', 'X', 'x@example.test', 'sari')"],
    ["session.token", "INSERT INTO session (id, expires_at, token, user_id) VALUES ('auth-2', 1, 'tok', 'u-2')"],
    [
      "exam_sessions.session_code",
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at) VALUES ('s-2', 'e-1', 'c-1', 'ABC123', 1, 2)"
    ],
    [
      "session_results.session_student_id",
      "INSERT INTO session_results (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count) VALUES ('r-2', 'ss-1', 's-1', 'e-1', 'Ani', 10, 1, 10)"
    ]
  ])("%s is unique", (column, insert) => {
    expect(() => db.exec(insert)).toThrow(`UNIQUE constraint failed: ${column}`)
  })

  test("users default to teachers and only one super admin can exist", () => {
    expect(db.prepare("SELECT role FROM user").pluck().all()).toEqual(["teacher", "teacher"])
    const promote = db.prepare("UPDATE user SET role = 'super_admin' WHERE id = ?")
    promote.run("u-1")
    expect(() => promote.run("u-2")).toThrow(/UNIQUE/)
    expect(db.prepare("SELECT id FROM user WHERE role = 'super_admin'").pluck().all()).toEqual(["u-1"])
  })

  test.each([
    ["classes", "user_id"],
    ["students", "class_id"],
    ["exam_sessions", "exam_id"],
    ["exam_sessions", "class_id"],
    ["session_students", "session_id"],
    ["session_results", "session_student_id"],
    ["session_results", "session_id"],
    ["session_results", "exam_id"]
  ])("%s.%s must point at an existing row", (table, column) => {
    const update = db.prepare(`UPDATE ${table} SET ${column} = ?`)
    expect(() => update.run(null)).toThrow(/NOT NULL/)
    expect(() => update.run("missing")).toThrow(/FOREIGN KEY/)
  })

  test.each([
    ["user", []],
    ["classes", ["session", "account"]],
    ["exams", ["session", "account", "classes", "students"]],
    ["students", ["session", "account", "classes", "exam_sessions"]],
    ["exam_sessions", ["session", "account", "classes", "students"]],
    ["session_students", ["session", "account", "classes", "students", "exam_sessions"]]
  ])("deleting from %s cascades to its dependents only", (table, left) => {
    expect(remaining()).toEqual(owned)
    db.exec(`DELETE FROM ${table}`)
    expect(remaining()).toEqual(left)
  })

  test("audit entries outlive the accounts they describe", () => {
    db.exec(
      "INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, target_label) VALUES ('a-1', 'u-1', 'user.delete', 'user', 'u-2', 'budi@example.test')"
    )
    db.exec("DELETE FROM user")
    expect(db.prepare("SELECT id, actor_user_id AS actor, target_label AS label FROM admin_audit_log").all()).toEqual([
      { id: "a-1", actor: null, label: "budi@example.test" }
    ])
  })

  test.each([
    ["exams_user_id_created_at_idx", "SELECT * FROM exams WHERE user_id = 'u' ORDER BY created_at DESC"],
    [
      "exams_is_public_banked_at_idx",
      "SELECT * FROM exams WHERE status = 'final' AND is_public = 1 AND banked_at IS NOT NULL ORDER BY banked_at DESC LIMIT 20"
    ],
    ["exams_pdf_upload_id_idx", "SELECT id FROM exams WHERE pdf_upload_id = 'p'"],
    [
      "ingest_jobs_status_created_at_idx",
      "SELECT * FROM ingest_jobs WHERE status = 'queued' OR (status = 'running' AND started_at < 5) ORDER BY created_at LIMIT 3"
    ],
    ["ingest_jobs_pdf_upload_id_idx", "SELECT id FROM ingest_jobs WHERE pdf_upload_id = 'p'"],
    ["pdf_uploads_user_id_idx", "SELECT id FROM pdf_uploads WHERE user_id = 'u' AND deleted_at IS NULL"],
    ["admin_audit_log_actor_user_id_idx", "SELECT id FROM admin_audit_log WHERE actor_user_id = 'u'"],
    ["classes_user_id_idx", "SELECT * FROM classes WHERE user_id = 'u'"],
    ["students_class_id_idx", "SELECT * FROM students WHERE class_id = 'c'"],
    ["exam_sessions_session_code_unique", "SELECT * FROM exam_sessions WHERE session_code = 'ABC123' LIMIT 1"],
    ["exam_sessions_exam_id_idx", "SELECT * FROM exam_sessions WHERE exam_id = 'e'"],
    ["session_students_session_id_idx", "SELECT * FROM session_students WHERE session_id = 's'"],
    ["session_students_student_id_idx", "SELECT id FROM session_students WHERE student_id = 'st'"],
    ["session_students_token_idx", "SELECT * FROM session_students WHERE token = 't'"],
    ["session_results_session_id_idx", "SELECT * FROM session_results WHERE session_id = 's'"],
    ["session_results_exam_id_idx", "SELECT * FROM session_results WHERE exam_id = 'e'"],
    ["exam_templates_user_id_idx", "SELECT id FROM exam_templates WHERE user_id = 'u'"],
    [
      "document_chunks_doc_id_source_idx",
      "SELECT id FROM document_chunks WHERE source = 'teacher_pdf' AND doc_id IN ('a') LIMIT 150"
    ],
    ["document_chunks_doc_id_source_idx", "DELETE FROM document_chunks WHERE doc_id = 'a'"],
    ["questions_exam_id_number_idx", "SELECT * FROM questions WHERE exam_id = 'e' ORDER BY number"],
    [
      "generation_jobs_status_created_at_idx",
      "SELECT id FROM generation_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 2"
    ],
    ["generation_jobs_exam_id_idx", "SELECT id FROM generation_jobs WHERE exam_id = 'e' ORDER BY created_at DESC"]
  ])("%s serves its lookup", (index, query) => {
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${query}`).all() as Array<{ detail: string }>)
      .map((row) => row.detail)
      .join("\n")
    expect(plan).toMatch(new RegExp(`USING (COVERING )?INDEX ${index}\\b`))
    expect(plan).not.toMatch(/SCAN ingest_jobs$/m)
    if (/^(exams_|questions_|generation_jobs_status)/.test(index)) expect(plan).not.toContain("TEMP B-TREE")
  })
})
