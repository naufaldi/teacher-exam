import { hashPassword } from "better-auth/crypto"
import type { Miniflare } from "miniflare"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest"
import { dryRunWorker, seedDevGuru, startWorker, workerVars } from "./fixtures/workerd"

const origin = "http://localhost:8787"
const adminPassword = "workerd-admin-password"
const samplePdf = readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf"))

let out: string
let persist: string
let mf: Miniflare

beforeAll(() => {
  out = dryRunWorker({ nodeEnv: "development" }).out
}, 180_000)

beforeEach(async () => {
  persist = mkdtempSync(join(tmpdir(), "pdf-deletion-workerd-"))
  mf = startWorker(out, { persist })
  await seedDevGuru(mf)
  const db = await mf.getD1Database("DB")
  await db.batch([
    db.prepare(
      "INSERT INTO user (id,name,email,email_verified,username,role) VALUES ('admin','Admin','admin@example.invalid',1,'admin','super_admin')"
    ),
    db.prepare(
      "INSERT INTO account (id,account_id,provider_id,user_id,password,created_at,updated_at) VALUES ('account-admin','admin','credential','admin',?,0,0)"
    ).bind(await hashPassword(adminPassword)),
    db.prepare(
      "INSERT INTO user (id,name,email,username) VALUES ('colleague','Rekan','rekan@example.invalid','rekan')"
    )
  ])
  await storePdf("user-workerd", "pdf-own")
  await storePdf("user-workerd", "pdf-own-2")
  await storePdf("colleague", "pdf-colleague")
}, 60_000)

afterAll(() => mf?.dispose())

async function storePdf(userId: string, id: string) {
  const key = `documents/${userId}/${id}/original.pdf`
  const db = await mf.getD1Database("DB")
  await (await mf.getR2Bucket("FILES")).put(key, samplePdf)
  await db.batch([
    db.prepare(
      "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status,extracted_text) VALUES (?,?,?,10,?,'ready','Teks')"
    ).bind(id, userId, `${id}.pdf`, key),
    db.prepare("INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,'teacher_pdf','Teks','{}')")
      .bind(`chunk-${id}`, id)
  ])
}

async function restart(options: { readonly r2: boolean }) {
  await mf.dispose()
  mf = startWorker(out, { persist, r2: options.r2 })
}

async function signIn(who: "teacher" | "admin"): Promise<string> {
  const response = who === "teacher"
    ? await mf.dispatchFetch(`${origin}/api/dev/login`, { method: "POST", headers: { origin } })
    : await mf.dispatchFetch(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.invalid", password: adminPassword })
    })
  expect(response.status).toBe(200)
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ")
}

const deletes = {
  teacherPdf: async () =>
    mf.dispatchFetch(`${origin}/api/pdf-uploads/pdf-own`, {
      method: "DELETE",
      headers: { cookie: await signIn("teacher"), origin }
    }),
  adminPdf: async () => adminDelete("materials/pdf-own", "pdf-own.pdf"),
  teacherAccount: async () =>
    mf.dispatchFetch(`${origin}/api/account`, {
      method: "POST",
      headers: { cookie: await signIn("teacher"), origin, "content-type": "application/json" },
      body: JSON.stringify({ confirm: "HAPUS" })
    }),
  adminAccount: async () => adminDelete("users/user-workerd", workerVars["DEV_AUTH_EMAIL"]!)
}

async function adminDelete(path: string, confirm: string) {
  return mf.dispatchFetch(`${origin}/api/admin/${path}/delete`, {
    method: "POST",
    headers: { cookie: await signIn("admin"), origin, "content-type": "application/json" },
    body: JSON.stringify({ confirm })
  })
}

async function runScheduled() {
  const worker = await mf.getWorker() as unknown as { scheduled: (options: { cron: string }) => Promise<unknown> }
  await worker.scheduled({ cron: "* * * * *" })
}

async function files() {
  return (await (await mf.getR2Bucket("FILES")).list()).objects.map((object) => object.key)
}

async function rows(sql: string) {
  return (await (await mf.getD1Database("DB")).prepare(sql).all()).results
}

const colleagueFile = "documents/colleague/pdf-colleague/original.pdf"
const secondFile = "documents/user-workerd/pdf-own-2/original.pdf"

test.each(
  [
    ["teacher deletes a PDF", "teacherPdf", ["pdf-colleague", "pdf-own-2"], [colleagueFile, secondFile]],
    ["super admin deletes a PDF", "adminPdf", ["pdf-colleague", "pdf-own-2"], [colleagueFile, secondFile]],
    ["teacher deletes their account", "teacherAccount", ["pdf-colleague"], [colleagueFile]],
    ["super admin deletes the account", "adminAccount", ["pdf-colleague"], [colleagueFile]]
  ] as const
)("%s while R2 is unavailable, and a later scheduled run removes the file", async (_, action, keptDocs, keptFiles) => {
  await restart({ r2: false })
  const response = await deletes[action]()
  expect(response.ok).toBe(true)
  expect(await rows("SELECT doc_id FROM document_chunks ORDER BY doc_id")).toEqual(
    keptDocs.map((doc_id) => ({ doc_id }))
  )
  expect(await rows("SELECT id FROM pdf_uploads WHERE extracted_text IS NOT NULL ORDER BY id")).toEqual(
    keptDocs.map((id) => ({ id }))
  )
  await runScheduled()

  await restart({ r2: true })
  expect(await files()).toHaveLength(3)
  await (await mf.getD1Database("DB")).prepare("UPDATE file_deletions SET next_attempt_at = 0").run()
  await runScheduled()

  expect(await files()).toEqual(keptFiles)
  expect(await rows("SELECT * FROM file_deletions")).toEqual([])
  await mf.dispose()
  rmSync(persist, { recursive: true, force: true })
}, 60_000)
