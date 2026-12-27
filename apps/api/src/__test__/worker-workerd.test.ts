import { hashPassword } from "better-auth/crypto"
import type { Miniflare } from "miniflare"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { dryRunWorker, migrationStatements, startWorker, workerVars } from "./fixtures/workerd"

const origin = "http://localhost:8787"

async function seedDevGuru(mf: Miniflare): Promise<void> {
  const db = await mf.getD1Database("DB")
  for (const statement of migrationStatements()) {
    await db.prepare(statement).run()
  }
  const now = Date.now()
  const password = await hashPassword(workerVars["DEV_AUTH_PASSWORD"]!)
  await db.batch([
    db.prepare(
      "INSERT INTO user (id, name, email, email_verified, username, profile_completed, created_at, updated_at) VALUES (?, ?, ?, 1, ?, 1, ?, ?)"
    ).bind("user-workerd", "Guru Workerd", workerVars["DEV_AUTH_EMAIL"], "guru.workerd", now, now),
    db.prepare(
      "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, 'credential', ?, ?, ?, ?)"
    ).bind("account-workerd", "user-workerd", "user-workerd", password, now, now)
  ])
}

async function devLoginCookie(mf: Miniflare): Promise<string> {
  const login = await mf.dispatchFetch(`${origin}/api/dev/login`, { method: "POST", headers: { origin } })
  expect(login.status).toBe(200)
  return login.headers.get("set-cookie")!.split(";")[0]!
}

async function postPdf(mf: Miniflare, cookie: string): Promise<Response> {
  const bytes = readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf"))
  const form = new FormData()
  form.append("file", new File([bytes], "materi.pdf", { type: "application/pdf" }))
  const encoded = new Response(form)
  return mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
    method: "POST",
    headers: { cookie, origin, "content-type": encoded.headers.get("content-type")! },
    body: await encoded.arrayBuffer()
  })
}

describe("Worker bundle in workerd", () => {
  let out: string
  let mf: Miniflare

  beforeAll(async () => {
    out = dryRunWorker({ nodeEnv: "development" }).out
    mf = startWorker(out)
    await seedDevGuru(mf)
  }, 180_000)

  afterAll(async () => {
    await mf?.dispose()
  })

  test("serves health after a D1 ping", async () => {
    const response = await mf.dispatchFetch(`${origin}/api/health`)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: "ok", service: "teacher-exam-api" })
  })

  test("signs the dev guru in and serves their session", async () => {
    const login = await mf.dispatchFetch(`${origin}/api/dev/login`, {
      method: "POST",
      headers: { origin }
    })
    expect(login.status).toBe(200)
    const cookie = login.headers.get("set-cookie")
    expect(cookie).toContain("better-auth.session_token")

    const me = await mf.dispatchFetch(`${origin}/api/me`, {
      headers: { cookie: cookie!.split(";")[0]!, origin }
    })
    expect(me.status).toBe(200)
    expect(await me.json()).toMatchObject({ email: workerVars["DEV_AUTH_EMAIL"] })
  })

  test("offers curriculum-backed generation for subjects whose Buku Siswa corpus ships with the app", async () => {
    const cookie = await devLoginCookie(mf)
    const response = await mf.dispatchFetch(`${origin}/api/curriculum/catalog`, { headers: { cookie, origin } })
    expect(response.status).toBe(200)
    const catalog = await response.json() as Array<
      { key: string; grades: Array<{ grade: number; availability: string }> }
    >
    const availability = (key: string, grade: number) =>
      catalog.find((subject) => subject.key === key)?.grades.find((entry) => entry.grade === grade)?.availability
    expect(availability("matematika", 5)).toBe("ready")
    expect(availability("ipas", 1)).toBe("disabled")
  })

  test("stores an uploaded PDF in the R2 binding and lists it for the teacher", async () => {
    const cookie = await devLoginCookie(mf)
    const upload = await postPdf(mf, cookie)
    expect(upload.status).toBe(201)
    const created = await upload.json() as { id: string; filename: string }
    expect(created.filename).toBe("materi.pdf")

    const bucket = await mf.getR2Bucket("FILES")
    const stored = await bucket.get(`documents/user-workerd/${created.id}/original.pdf`)
    expect(stored).not.toBeNull()
    expect(stored!.size).toBe(readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf")).length)

    const list = await mf.dispatchFetch(`${origin}/api/pdf-uploads`, { headers: { cookie, origin } })
    expect(list.status).toBe(200)
    expect(JSON.stringify(await list.json())).toContain(created.id)
  })

  test("fails PDF uploads with an explicit error when the R2 binding is missing", async () => {
    const noR2 = startWorker(out, { r2: false })
    try {
      await seedDevGuru(noR2)
      const cookie = await devLoginCookie(noR2)
      const upload = await postPdf(noR2, cookie)
      expect(upload.status).toBe(503)
      expect(await upload.json()).toEqual({
        error: "Missing R2 binding FILES. Bind the teacher-exam R2 bucket to this Worker."
      })
    } finally {
      await noR2.dispose()
    }
  }, 60_000)

  test("a deploy bundle never signs anyone in through dev login", async () => {
    const deployOut = dryRunWorker({ nodeEnv: "production" }).out
    const withoutDevVars = Object.fromEntries(Object.entries(workerVars).filter(([key]) => !key.startsWith("DEV_AUTH")))
    for (const vars of [withoutDevVars, workerVars]) {
      const production = startWorker(deployOut, { vars })
      try {
        await seedDevGuru(production)
        const login = await production.dispatchFetch(`${origin}/api/dev/login`, { method: "POST", headers: { origin } })
        expect(login.status).not.toBe(200)
        expect(login.headers.get("set-cookie")).toBeNull()
      } finally {
        await production.dispose()
      }
    }
  }, 120_000)

  test("rejects API requests with an explicit error when the D1 binding is missing", async () => {
    const noDb = startWorker(out, { d1: false })
    try {
      for (const path of ["/api/health", "/api/exams"]) {
        const response = await noDb.dispatchFetch(`${origin}${path}`)
        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({
          error: "Missing D1 binding DB. Bind the teacher-exam D1 database to this Worker."
        })
      }
    } finally {
      await noDb.dispose()
    }
  }, 60_000)
})
