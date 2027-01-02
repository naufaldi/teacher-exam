import { account, adminAuditLog, documentChunks } from "@teacher-exam/db/schema"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { AdminGroup } from "../../api/groups/admin"
import { AuthError, TestAuthServiceLayer } from "../../api/services/auth-service"
import { getPdfUploadDetail, listPdfUploads } from "../../lib/pdf-upload-service"
import { adminApp, conflict, HOUR, mismatch, missing, V1, v1, versioned } from "./admin-helpers"

const owner = "synthetic@example.invalid"
const unauthorized = { status: 401, body: { _tag: "ApiUnauthorizedSimple", error: "Unauthorized" } }
const forbidden = {
  status: 403,
  body: { _tag: "ApiForbidden", error: "Forbidden", message: "Super admin only" }
}
const ids = (page: { items: Array<{ id: string }> }) => page.items.map((item) => item.id)

const reads = ["overview", "users", "exams", "classes", "sessions", "materials", "templates?offset=200"]
  .concat(["audit?offset=200", "exams/exam", "sessions/past/submissions"])
const deletions: Array<[string, string, string, string, string]> = [
  ["users/teacher/delete", owner, "email guru", "user teacher", "user.delete"],
  ["exams/exam/delete", "UH", "judul lembar", "exam exam", "exam.delete"],
  ["classes/cls/delete", "5A", "nama kelas", "class cls", "class.delete"],
  ["materials/pdf/delete", "materi.pdf", "nama file", "material pdf", "material.delete"]
]
const writes: Array<[string, unknown?]> = [
  ...deletions.map(([path, confirm]): [string, unknown] => [path, { confirm }]),
  ...versioned.map(([path, json]): [string, unknown] => [path, { expectedUpdatedAt: v1, ...json }]),
  ["exams/exam/visibility", { isPublic: true }],
  ["sessions/soon/close"]
]

it("denies every admin endpoint to anonymous callers and teachers", async () => {
  const app = adminApp(createTestApp())
  const before = app.snapshot()
  const all: Array<[string, string, unknown?]> = [
    ...reads.map((path): [string, string] => ["GET", path]),
    ...writes.map(([path, json]): [string, string, unknown] => ["POST", path, json])
  ]
  expect(all).toHaveLength(Object.keys(AdminGroup.endpoints).length)
  for (const [method, path, json] of all) {
    expect(await app.send(method, path, json, null), path).toEqual(unauthorized)
    expect(await app.send(method, path, json, "teacher"), path).toEqual(forbidden)
  }
  expect(app.snapshot()).toEqual(before)
})

it("requires a fresh session of a super admin whose only sign-in is a password", async () => {
  const authLayer = TestAuthServiceLayer({
    getSession: (headers, options) => {
      const id = headers.get("x-test-user") ?? ""
      if (id === "broken") return Effect.fail(new AuthError({ cause: "down" }))
      return Effect.succeed(
        options?.fresh ? { user: { id, email: `${id}@example.invalid` }, session: { id, userId: id } } : null
      )
    }
  })
  const app = createTestApp({ authLayer })
  app.seed.superAdmin()
  const open = (as = "admin") => app.get("/admin/overview", { as })
  expect(await open("broken")).toMatchObject(unauthorized)
  expect(await open("ghost")).toMatchObject(forbidden)
  expect((await open()).status).toBe(200)

  app.insert(account, { id: "g", accountId: "g", providerId: "google", userId: "admin" })
  expect(await open()).toMatchObject(forbidden)
  app.store.exec("DELETE FROM account WHERE user_id = 'admin'")
  expect(await open()).toMatchObject(forbidden)
})

it("shows data across all teachers", async () => {
  const app = adminApp(createTestApp())
  app.seed.exam({ id: "theirs", userId: "other", title: "Lain", createdAt: new Date(V1) })
  expect(await app.read("overview")).toEqual({
    teachers: 2,
    exams: 4,
    publicSheets: 1,
    questions: 3,
    classes: 1,
    students: 2,
    templates: 1,
    sessions: 2,
    submissions: 1,
    materials: 1
  })

  const users = await app.read("users")
  expect(ids(users).sort()).toEqual(["admin", "other", "teacher"])
  expect(users.items.find((u: { id: string }) => u.id === "admin")).toMatchObject({ role: "super_admin" })
  expect(await app.read("users?q=synthetic")).toMatchObject({
    items: [{
      id: "teacher",
      email: owner,
      school: "SD Lama",
      providers: ["credential"],
      examCount: 3,
      classCount: 1,
      lastLoginAt: null,
      updatedAt: v1
    }],
    nextOffset: null
  })
  expect((await app.read("users?q=other")).items[0]).toMatchObject({ providers: [], examCount: 1 })
  expect(users.items[0]).not.toHaveProperty("username")

  const exams = await app.read("exams")
  expect(exams.items[3]).toMatchObject({ id: "theirs", ownerEmail: "other@example.invalid", inBank: false })
  expect(exams.items[0]).not.toHaveProperty("topics")
  expect(ids(await app.read("exams?q=UH"))).toEqual(["exam"])
  expect(await app.read("exams/done")).toMatchObject({
    exam: { id: "done", ownerId: "teacher", ownerEmail: owner, questionCount: 1, isPublic: true, inBank: true },
    questions: [{ id: "q-done", text: "2 + 2 = ?" }],
    examLock: "none",
    questionLock: "attempts"
  })
  expect(await app.read("exams/planned")).toMatchObject({ examLock: "active_session", questionLock: "active_session" })

  expect((await app.read("classes")).items).toMatchObject([{
    id: "cls",
    ownerEmail: owner,
    studentCount: 2,
    students: [{ id: "sat", hasSubmissions: true }, { id: "stu", hasSubmissions: false }]
  }])
  expect(await app.read("classes?q=nothing")).toEqual({ items: [], nextOffset: null })
  expect((await app.read("sessions?q=SOON")).items).toMatchObject([
    { id: "soon", examTitle: "Ujian", className: "5A", ownerEmail: owner, status: "scheduled", participantCount: 0 }
  ])
  expect((await app.read("sessions")).items.find((s: { id: string }) => s.id === "past"))
    .toMatchObject({ participantCount: 1, submittedCount: 1 })

  app.seed.attempt({ id: "att2", sessionId: "past", studentName: "Ani" })
  const none = { resultId: null, resultUpdatedAt: null, submittedAt: null, score: null, gradedStatus: null }
  expect(await app.read("sessions/past/submissions")).toMatchObject([
    { id: "att2", ...none, correctCount: null, totalCount: null },
    { id: "att", resultId: "res", resultUpdatedAt: v1, score: 0, correctCount: 0, totalCount: 1, gradedStatus: "auto" }
  ])
  expect((await app.read("templates")).items).toMatchObject([
    { id: "tpl", name: "UTS", ownerId: "teacher", ownerEmail: owner, usageCount: 0, updatedAt: v1 }
  ])
})

it("reads PDF metadata without loading extracted text", async () => {
  const app = adminApp(createTestApp({ driver: "d1" }))
  app.insert(documentChunks, {
    id: "c",
    docId: "pdf",
    source: "teacher_pdf",
    content: "private content",
    metadata: { page: 1 }
  })
  expect((await app.run(listPdfUploads("teacher"))).items)
    .toMatchObject([{ id: "pdf", filename: "materi.pdf", fileSize: 10 }])
  expect(await app.run(getPdfUploadDetail("teacher", "pdf")))
    .toMatchObject({ id: "pdf", pageCount: 2, pagesWithoutText: [2] })
  expect((await app.read("materials?q=materi")).items)
    .toMatchObject([{ id: "pdf", ownerEmail: owner, deleted: false }])

  const queries = app.prepared.filter((sql) => sql.includes("pdf_uploads"))
  expect(queries).toHaveLength(3)
  for (const sql of queries) {
    expect(app.store.prepare(sql).columns().map((column) => column.column)).not.toContain("extracted_text")
  }
})

it("pages through more than 200 rows within D1's 100-variable limit", async () => {
  const app = adminApp(createTestApp({ driver: "d1" }))
  app.store.exec(`
    CREATE TEMP TABLE n AS WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 205) SELECT i FROM c;
    INSERT INTO user (id, name, email, username) SELECT 'u' || i, 'G', 'u' || i || '@x.test', 'u' || i FROM n;
    INSERT INTO account (id, account_id, provider_id, user_id) SELECT 'a' || i, 'a' || i, 'google', 'u' || i FROM n;
    INSERT INTO classes (id, user_id, name) SELECT 'c' || i, 'u' || i, 'K' FROM n;
    INSERT INTO students (id, class_id, name) SELECT 's' || i, 'c' || i, 'S' FROM n;
    INSERT INTO exams (id, user_id, title, grade, difficulty) SELECT 'e' || i, 'other', 'L', 4, 'mudah' FROM n;
    INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, target_label)
      SELECT 'l' || i, 'admin', 'exam.publish', 'exam', 'e' || i, 'L' FROM n;
  `)
  for (const [list, total] of [["users", 208], ["classes", 206], ["exams", 208], ["audit", 205]] as const) {
    const first = await app.read(list)
    const second = await app.read(`${list}?offset=200`)
    expect([first.items.length, first.nextOffset, second.nextOffset]).toEqual([200, 200, null])
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(total)
  }
  expect((await app.read("users?q=u7@")).items)
    .toMatchObject([{ providers: ["google"], classCount: 1, examCount: 0 }])
  expect((await app.read("classes?q=u7@")).items[0].students)
    .toEqual([{ id: "s7", name: "S", identifier: null, hasSubmissions: false }])
  expect(Math.max(...app.prepared.map((sql) => sql.split("?").length - 1))).toBeLessThanOrEqual(100)
})

it.each(deletions)(
  "%s needs the typed confirmation and is audited",
  async (path, confirm, expected, target, action) => {
    const app = adminApp(createTestApp())
    const [type, id] = target.split(" ")
    const before = app.snapshot()
    expect(await app.act(path, { confirm: "salah" })).toEqual(mismatch(expected))
    expect(await app.act(path.replace(`/${id}/`, "/nope/"), { confirm })).toEqual(missing(`${type} nope`))
    expect(app.snapshot()).toEqual(before)

    expect((await app.act(path, { confirm: ` ${confirm} ` })).status).toBe(204)
    expect(app.audit()).toMatchObject([{ action, actor_user_id: "admin", target_type: type, target_id: id }])
    expect(await app.act(path, { confirm })).toEqual(missing(target))
  }
)

it("deletes only the chosen teacher and never a super admin", async () => {
  const app = adminApp(createTestApp())
  app.seed.exam({ id: "theirs", userId: "other" })
  expect(await app.act("users/admin/delete", { confirm: "admin@example.invalid" }))
    .toEqual(conflict("Super admin tidak bisa menghapus akunnya sendiri"))
  app.store.exec("DROP INDEX user_single_super_admin; UPDATE user SET role = 'super_admin' WHERE id = 'other'")
  expect(await app.act("users/other/delete", { confirm: "other@example.invalid" }))
    .toEqual(conflict("Akun super admin tidak bisa dihapus dari sini"))
  expect(app.audit()).toEqual([])

  expect((await app.act("users/teacher/delete", { confirm: owner.toUpperCase() })).status).toBe(204)
  expect(app.rows("SELECT id FROM user ORDER BY id")).toEqual([{ id: "admin" }, { id: "other" }])
  expect(app.rows("SELECT id FROM exams")).toEqual([{ id: "theirs" }])
  expect(app.rows("SELECT id FROM questions")).toEqual([])
})

it("publishes, unpublishes and closes with an audit trail, newest first", async () => {
  const app = adminApp(createTestApp())
  app.insert(adminAuditLog, {
    action: "old",
    targetType: "exam",
    targetId: "x",
    targetLabel: "X",
    createdAt: new Date(Date.now() - HOUR)
  })
  for (const isPublic of [true, false]) {
    expect(await app.act("exams/exam/visibility", { isPublic })).toMatchObject({ status: 200, body: { isPublic } })
    expect(app.row("SELECT is_public AS p FROM exams WHERE id = 'exam'").p).toBe(Number(isPublic))
  }
  expect((await app.act("sessions/soon/close")).status).toBe(204)
  expect(app.row("SELECT status FROM exam_sessions WHERE id = 'soon'").status).toBe("closed")

  const actorEmail = "admin@example.invalid"
  expect((await app.read("audit")).items.map((e: any) => [e.action, e.actorEmail, e.targetLabel, e.detail])).toEqual([
    ["session.close", actorEmail, "SOON01", null],
    ["exam.unpublish", actorEmail, "UH", null],
    ["exam.publish", actorEmail, "UH", null],
    ["old", null, "X", null]
  ])
  expect(await app.send("GET", "exams/nope")).toEqual(missing("exam nope"))
  expect(await app.act("exams/nope/visibility", { isPublic: true })).toEqual(missing("exam nope"))
  expect(await app.act("sessions/nope/close")).toEqual(missing("session nope"))
  expect(await app.send("GET", "sessions/nope/submissions")).toEqual(missing("session nope"))
  expect(app.audit()).toHaveLength(4)
})

it("rolls back the audit row when the change fails", async () => {
  const app = adminApp(createTestApp())
  app.store.exec("CREATE TRIGGER refuse BEFORE DELETE ON exams BEGIN SELECT RAISE(ABORT, 'synthetic'); END")
  expect((await app.act("exams/exam/delete", { confirm: "UH" })).status).toBe(500)
  expect(app.audit()).toEqual([])
})
