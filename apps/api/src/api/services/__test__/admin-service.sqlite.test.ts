import { applySqliteMigrations } from "@teacher-exam/db/apply-sqlite-migrations"
import Database from "better-sqlite3"
import { Effect, Either, Layer } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { createSuperAdminStatements } from "../../../lib/super-admin-bootstrap-sql"

const NOW = Date.now()
const OWNER_HASH = `${"a".repeat(32)}:${"b".repeat(128)}`

async function freshDb() {
  const file = join(mkdtempSync(join(tmpdir(), "teacher-exam-admin-")), "admin.sqlite")
  await applySqliteMigrations(file)
  const sqlite = new Database(file)
  try {
    const addUser = sqlite.prepare(
      "INSERT INTO user (id, name, email, username, email_verified) VALUES (?, ?, ?, ?, ?)"
    )
    addUser.run("guru-1", "Guru Satu", "guru1@synthetic.test", "guru1", 1)
    addUser.run("guru-2", "Guru Dua", "guru2@synthetic.test", "guru2", 1)
    addUser.run("unverified", "Belum", "unverified@synthetic.test", "unverified", 0)
    addUser.run("password-only", "Sandi", "password@synthetic.test", "password-only", 1)
    const addAccount = sqlite.prepare(
      "INSERT INTO account (id, account_id, provider_id, user_id, password) VALUES (?, ?, ?, ?, ?)"
    )
    addAccount.run("acc-guru-1", "g-guru-1", "google", "guru-1", null)
    addAccount.run("acc-guru-2", "g-guru-2", "google", "guru-2", null)
    addAccount.run("acc-unverified", "g-unverified", "google", "unverified", null)
    addAccount.run("acc-password", "password@synthetic.test", "credential", "password-only", "hash-must-stay")
    for (
      const statement of createSuperAdminStatements({
        email: "owner@synthetic.test",
        passwordHash: OWNER_HASH,
        userId: "owner",
        accountId: "acc-owner",
        auditId: "audit-owner",
        username: "owner",
        nowMs: NOW - 1_000
      })
    ) sqlite.exec(statement)
    sqlite.prepare("INSERT INTO classes (id, user_id, name) VALUES ('cls-1', 'guru-1', '5A')").run()
    sqlite.prepare("INSERT INTO students (id, class_id, name) VALUES ('stu-1', 'cls-1', 'Budi')").run()
    sqlite.prepare(
      "INSERT INTO exams (id, user_id, title, grade, difficulty, status, is_public, banked_at) VALUES ('exam-1', 'guru-1', 'UH IPAS', 5, 'sedang', 'final', 1, ?)"
    ).run(NOW)
    sqlite.prepare(
      "INSERT INTO questions (id, exam_id, number, text, correct_answer, status) VALUES ('q-1', 'exam-1', 1, '2 + 2 = ?', 'b', 'accepted')"
    ).run()
    sqlite.prepare(
      "INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, status) VALUES ('ses-1', 'exam-1', 'cls-1', 'ABC123', ?, ?, 'open')"
    ).run(NOW - 60_000, NOW + 60_000)
  } finally {
    sqlite.close()
  }
  return file
}

function query<T>(file: string, sql: string): Array<T> {
  const sqlite = new Database(file, { readonly: true })
  try {
    return sqlite.prepare(sql).all() as Array<T>
  } finally {
    sqlite.close()
  }
}

async function loadAdmin(file: string, queries: Array<ReadonlyArray<unknown>> = []) {
  const statements: Array<string> = []
  vi.resetModules()
  vi.doMock("@teacher-exam/db", async () => await import("@teacher-exam/db/schema"))
  const [admin, { DbClient }, SqliteDrizzle, { SqliteClient }, schema] = await Promise.all([
    import("../admin-service"),
    import("../db"),
    import("@effect/sql-drizzle/Sqlite"),
    import("@effect/sql-sqlite-node"),
    import("@teacher-exam/db/schema")
  ])
  const dbLayer = Layer.effect(
    DbClient,
    Effect.map(
      SqliteDrizzle.makeWithConfig(
        {
          schema: schema as Record<string, unknown>,
          logger: {
            logQuery: (query: string, params: ReadonlyArray<unknown>) => {
              statements.push(query)
              queries.push(params)
            }
          }
        } as Parameters<typeof SqliteDrizzle.makeWithConfig>[0]
      ),
      (db) => db as never
    )
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })))
  const layer = admin.AdminServiceLive.pipe(Layer.provideMerge(dbLayer))
  const run = <A, E>(f: (svc: typeof admin.AdminService.Service) => Effect.Effect<A, E>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const svc = yield* admin.AdminService
          return yield* Effect.either(f(svc))
        }).pipe(Effect.provide(layer))
      )
    )
  return { run, dbLayer, statements }
}

const superAdmins = (file: string) => query<{ id: string }>(file, "SELECT id FROM user WHERE role = 'super_admin'")
const auditActions = (file: string) =>
  query<{ action: string; actor: string | null; target: string }>(
    file,
    "SELECT action, actor_user_id AS actor, target_id AS target FROM admin_audit_log ORDER BY created_at, rowid"
  )

describe("super admin management against SQLite", () => {
  async function withAdmin() {
    const file = await freshDb()
    const loaded = await loadAdmin(file)
    return { file, ...loaded }
  }

  it("reads teacher and admin PDF metadata without returning extracted text from SQLite", async () => {
    const { dbLayer, file, run, statements } = await withAdmin()
    const { getPdfUploadDetail, listPdfUploads } = await import("../../../lib/pdf-upload-service")
    const sqlite = new Database(file)
    try {
      sqlite.exec(`
        INSERT INTO pdf_uploads (id, user_id, file_name, file_size, storage_key, status, extracted_text, page_count)
        VALUES ('doc', 'guru-1', 'materi.pdf', 10, 'key', 'ready', 'private content', 2);
        INSERT INTO document_chunks (id, doc_id, source, content, metadata)
        VALUES ('chunk', 'doc', 'teacher_pdf', 'private content', '{"page":1}');
      `)
      const list = await Effect.runPromise(listPdfUploads("guru-1").pipe(Effect.provide(dbLayer)))
      expect(list.items).toMatchObject([{ id: "doc", filename: "materi.pdf", fileSize: 10 }])
      const detail = await Effect.runPromise(getPdfUploadDetail("guru-1", "doc").pipe(Effect.provide(dbLayer)))
      expect(detail).toMatchObject({ id: "doc", pageCount: 2, pagesWithoutText: [2] })
      const admin = Either.getOrThrow(await run((svc) => svc.listMaterials({ q: "materi" })))
      expect(admin.items).toMatchObject([{ id: "doc", ownerEmail: "guru1@synthetic.test", deleted: false }])
      const reads = statements.filter((sql) => sql.includes("pdf_uploads"))
      expect(reads).toHaveLength(3)
      for (const sql of reads) {
        expect(sqlite.prepare(sql).columns().map((column) => column.column)).not.toContain("extracted_text")
      }
    } finally {
      sqlite.close()
    }
  })

  it("lets only the super admin through", async () => {
    const { run } = await withAdmin()

    expect(await run((svc) => svc.requireSuperAdmin("owner"))).toEqual(Either.right({ userId: "owner" }))
    const teacher = await run((svc) => svc.requireSuperAdmin("guru-1"))
    expect(Either.isLeft(teacher) && teacher.left).toMatchObject({ _tag: "AdminAccessDenied" })
  })

  it("denies a super admin who is linked to Google or has no password", async () => {
    const { file, run } = await withAdmin()
    const sqlite = new Database(file)
    sqlite.exec(
      "INSERT INTO account (id, account_id, provider_id, user_id) VALUES ('g-owner', 'google-owner', 'google', 'owner')"
    )
    sqlite.close()

    const linked = await run((svc) => svc.requireSuperAdmin("owner"))
    expect(Either.isLeft(linked) && linked.left).toMatchObject({ _tag: "AdminAccessDenied" })

    const again = new Database(file)
    again.exec("DELETE FROM account WHERE user_id = 'owner'")
    again.close()
    const noPassword = await run((svc) => svc.requireSuperAdmin("owner"))
    expect(Either.isLeft(noPassword) && noPassword.left).toMatchObject({ _tag: "AdminAccessDenied" })
  })

  it("sees every teacher's data across accounts", async () => {
    const { run } = await withAdmin()

    const users = await run((svc) => svc.listUsers({}))
    const exams = await run((svc) => svc.listExams({}))
    const overview = await run((svc) => svc.overview())

    expect(Either.getOrThrow(users).items.map((u) => [u.email, u.role])).toContainEqual([
      "owner@synthetic.test",
      "super_admin"
    ])
    expect(Either.getOrThrow(exams).items.map((e) => [e.id, e.ownerEmail, e.questionCount])).toEqual([
      ["exam-1", "guru1@synthetic.test", 1]
    ])
    expect(Either.getOrThrow(overview)).toMatchObject({ teachers: 4, exams: 1, classes: 1, students: 1, sessions: 1 })
  })

  it("lists more than 100 teachers and classes within D1's 100-variable limit", async () => {
    const file = await freshDb()
    const sqlite = new Database(file)
    const addUser = sqlite.prepare("INSERT INTO user (id, name, email, username) VALUES (?, ?, ?, ?)")
    const addAccount = sqlite.prepare(
      "INSERT INTO account (id, account_id, provider_id, user_id) VALUES (?, ?, 'google', ?)"
    )
    const addClass = sqlite.prepare("INSERT INTO classes (id, user_id, name) VALUES (?, ?, ?)")
    const addStudent = sqlite.prepare("INSERT INTO students (id, class_id, name) VALUES (?, ?, ?)")
    for (let i = 0; i < 150; i++) {
      addUser.run(`bulk-${i}`, `Guru ${i}`, `bulk${i}@synthetic.test`, `bulk${i}`)
      addAccount.run(`bulk-acc-${i}`, `g-bulk-${i}`, `bulk-${i}`)
      addClass.run(`bulk-cls-${i}`, `bulk-${i}`, `Kelas ${i}`)
      addStudent.run(`bulk-stu-${i}`, `bulk-cls-${i}`, `Siswa ${i}`)
    }
    sqlite.close()
    const queries: Array<ReadonlyArray<unknown>> = []
    const { run } = await loadAdmin(file, queries)

    const users = Either.getOrThrow(await run((svc) => svc.listUsers({}))).items
    const classes = Either.getOrThrow(await run((svc) => svc.listClasses({}))).items

    expect(users).toHaveLength(155)
    expect(users.find((u) => u.id === "bulk-7")).toMatchObject({ providers: ["google"], classCount: 1, examCount: 0 })
    expect(users.find((u) => u.id === "guru-1")).toMatchObject({ classCount: 1, examCount: 1 })
    expect(classes).toHaveLength(151)
    expect(classes.find((c) => c.id === "bulk-cls-7")?.students).toEqual([
      { id: "bulk-stu-7", name: "Siswa 7", identifier: null, hasSubmissions: false }
    ])
    expect(Math.max(...queries.map((params) => params.length))).toBeLessThanOrEqual(100)
  })

  it("deletes a teacher only with their email typed, and records who did it", async () => {
    const { file, run } = await withAdmin()

    const wrong = await run((svc) => svc.deleteUser("owner", "guru-1", "guru2@synthetic.test"))
    expect(Either.isLeft(wrong) && wrong.left).toMatchObject({ _tag: "AdminConfirmationMismatch" })
    expect(query(file, "SELECT id FROM user WHERE id = 'guru-1'")).toHaveLength(1)

    const ok = await run((svc) => svc.deleteUser("owner", "guru-1", "guru1@synthetic.test"))

    expect(Either.isRight(ok)).toBe(true)
    expect(query(file, "SELECT id FROM user WHERE id = 'guru-1'")).toEqual([])
    expect(query(file, "SELECT id FROM exams WHERE user_id = 'guru-1'")).toEqual([])
    expect(query(file, "SELECT id FROM user WHERE id = 'guru-2'")).toHaveLength(1)
    expect(auditActions(file).at(-1)).toEqual({ action: "user.delete", actor: "owner", target: "guru-1" })
  })

  it("cannot remove its own access", async () => {
    const { file, run } = await withAdmin()

    const self = await run((svc) => svc.deleteUser("owner", "owner", "owner@synthetic.test"))

    expect(Either.isLeft(self) && self.left).toMatchObject({ _tag: "AdminSelfProtection" })
    expect(superAdmins(file)).toEqual([{ id: "owner" }])
  })

  it("unpublishes and deletes an exam with an audit trail", async () => {
    const { file, run } = await withAdmin()

    await run((svc) => svc.setExamVisibility("owner", "exam-1", false))
    expect(query(file, "SELECT is_public AS p FROM exams WHERE id = 'exam-1'")).toEqual([{ p: 0 }])

    const wrong = await run((svc) => svc.deleteExam("owner", "exam-1", "salah"))
    expect(Either.isLeft(wrong)).toBe(true)
    await run((svc) => svc.deleteExam("owner", "exam-1", "UH IPAS"))

    expect(query(file, "SELECT id FROM exams")).toEqual([])
    expect(query(file, "SELECT id FROM questions")).toEqual([])
    expect(auditActions(file).slice(-2).map((a) => a.action)).toEqual(["exam.unpublish", "exam.delete"])
  })

  it("closes a session and deletes a class with confirmation", async () => {
    const { file, run } = await withAdmin()

    await run((svc) => svc.closeSession("owner", "ses-1"))
    expect(query(file, "SELECT status FROM exam_sessions WHERE id = 'ses-1'")).toEqual([{ status: "closed" }])

    await run((svc) => svc.deleteClass("owner", "cls-1", "5A"))
    expect(query(file, "SELECT id FROM classes")).toEqual([])
    expect(auditActions(file).slice(-2).map((a) => a.action)).toEqual(["session.close", "class.delete"])
  })

  it("shows the audit trail newest first with who acted", async () => {
    const { run } = await withAdmin()
    await run((svc) => svc.closeSession("owner", "ses-1"))

    const audit = Either.getOrThrow(await run((svc) => svc.listAudit({}))).items

    expect(audit.map((e) => [e.action, e.actorEmail, e.targetLabel])).toEqual([
      ["session.close", "owner@synthetic.test", "ABC123"],
      ["super_admin.bootstrap", "owner@synthetic.test", "owner@synthetic.test"]
    ])
  })

  it("reaches every exam and audit entry past the first page of 200", async () => {
    const { file, run } = await withAdmin()
    const sqlite = new Database(file)
    const addExam = sqlite.prepare(
      "INSERT INTO exams (id, user_id, title, grade, difficulty, created_at) VALUES (?, 'guru-2', ?, 4, 'mudah', ?)"
    )
    const addAudit = sqlite.prepare(
      "INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, target_label, created_at) VALUES (?, 'owner', 'exam.publish', 'exam', ?, ?, ?)"
    )
    for (let i = 0; i < 205; i++) {
      addExam.run(`page-exam-${i}`, `Latihan ${i}`, NOW - 1_000_000 - i * 1000)
      addAudit.run(`page-audit-${i}`, `page-exam-${i}`, `Latihan ${i}`, NOW - 1_000_000 - i * 1000)
    }
    sqlite.close()

    const first = Either.getOrThrow(await run((svc) => svc.listExams({})))
    const second = Either.getOrThrow(await run((svc) => svc.listExams({ offset: 200 })))
    const auditFirst = Either.getOrThrow(await run((svc) => svc.listAudit({})))
    const auditSecond = Either.getOrThrow(await run((svc) => svc.listAudit({ offset: 200 })))

    expect(first.items).toHaveLength(200)
    expect(first.nextOffset).toBe(200)
    expect(second.items).toHaveLength(6)
    expect(second.nextOffset).toBeNull()
    const ids = new Set([...first.items, ...second.items].map((e) => e.id))
    expect(ids.size).toBe(206)
    expect(ids.has("page-exam-204")).toBe(true)
    expect(auditFirst.nextOffset).toBe(200)
    expect(auditSecond.items.map((e) => e.targetId)).toContain("page-exam-204")
  })
})
