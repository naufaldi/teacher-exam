import Database from "better-sqlite3"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { applySqliteMigrations } from "../../apply-sqlite-migrations"

const directories: Array<string> = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

async function migrated(): Promise<Database.Database> {
  const directory = mkdtempSync(join(tmpdir(), "generation-indexes-"))
  directories.push(directory)
  const file = join(directory, "test.sqlite")
  await applySqliteMigrations(file, { requireExisting: false })
  return new Database(file)
}

function plan(db: Database.Database, query: string): string {
  return (db.prepare("EXPLAIN QUERY PLAN " + query).all() as Array<{ detail: string }>)
    .map((row) => row.detail)
    .join(" | ")
}

describe("generation hot-path indexes", () => {
  test("chunk retrieval for one document searches by index instead of scanning every teacher's chunks", async () => {
    const db = await migrated()
    expect(plan(db, "SELECT id FROM document_chunks WHERE source = 'teacher_pdf' AND doc_id IN ('a') LIMIT 150"))
      .toMatch(/USING INDEX document_chunks_doc_id_source_idx/)
    expect(plan(db, "DELETE FROM document_chunks WHERE doc_id = 'a'")).toMatch(/document_chunks_doc_id_source_idx/)
    db.close()
  })

  test("loading a generated sheet reads its questions in order through the exam index", async () => {
    const db = await migrated()
    const detail = plan(db, "SELECT * FROM questions WHERE exam_id = 'e' ORDER BY number")
    expect(detail).toMatch(/USING INDEX questions_exam_id_number_idx/)
    expect(detail).not.toMatch(/TEMP B-TREE/)
    db.close()
  })

  test("job polling and exam job lookups avoid full scans of generation_jobs", async () => {
    const db = await migrated()
    const queued = plan(db, "SELECT id FROM generation_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 2")
    expect(queued).toMatch(/USING INDEX generation_jobs_status_created_at_idx/)
    expect(queued).not.toMatch(/TEMP B-TREE/)
    expect(plan(db, "SELECT id FROM generation_jobs WHERE exam_id = 'e' ORDER BY created_at DESC"))
      .toMatch(/USING INDEX generation_jobs_exam_id_idx/)
    db.close()
  })
})
