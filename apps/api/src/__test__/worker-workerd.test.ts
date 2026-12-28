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

  test(
    "generates a combined sheet in workerd without attaching the PDF, and refuses one whose stored file is gone",
    async () => {
      const requests: Array<Record<string, unknown>> = []
      const questions = Array.from({ length: 5 }, (_, i) => ({
        _tag: "mcq_single",
        number: i + 1,
        text: "Soal pecahan " + (i + 1),
        option_a: "1/2",
        option_b: "1/3",
        option_c: "1/4",
        option_d: "1/5",
        correct_answer: "a",
        topic: "Pecahan",
        difficulty: "sedang"
      }))
      const generating = startWorker(out, {
        vars: { ...workerVars, USE_RAG: "1" },
        outbound: async (request) => {
          requests.push(await request.json() as Record<string, unknown>)
          return Response.json({
            status: "completed",
            output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ questions }) }] }],
            usage: {
              input_tokens: 100,
              input_tokens_details: { cached_tokens: 0 },
              output_tokens: 50,
              total_tokens: 150
            }
          })
        }
      })
      try {
        await seedDevGuru(generating)
        const cookie = await devLoginCookie(generating)
        const upload = await postPdf(generating, cookie)
        expect(upload.status).toBe(201)
        const { id } = await upload.json() as { id: string }
        const db = await generating.getD1Database("DB")
        await db.prepare("UPDATE pdf_uploads SET status = 'ready' WHERE id = ?").bind(id).run()
        await db.prepare(
          "INSERT INTO document_chunks (id, doc_id, source, content, metadata) VALUES ('workerd-chunk', ?, 'teacher_pdf', ?, '{}')"
        ).bind(id, "Pecahan senilai adalah pecahan yang nilainya sama. Contoh 1/2 sama dengan 2/4.").run()

        const generate = () =>
          generating.dispatchFetch(`${origin}/api/ai/generate`, {
            method: "POST",
            headers: { cookie, origin, "content-type": "application/json" },
            body: JSON.stringify({
              sourceMode: "combine",
              subject: "matematika",
              grade: 5,
              difficulty: "sedang",
              topics: ["Pecahan"],
              reviewMode: "fast",
              totalSoal: 5,
              pdfUploadId: id
            })
          })

        const created = await generate()
        expect(created.status).toBe(201)
        const exam = await created.json() as { questions: Array<{ text: string }> }
        expect(exam.questions.map((question) => question.text)).toEqual(questions.map((question) => question.text))
        expect(requests).toHaveLength(1)
        expect(JSON.stringify(requests[0])).not.toContain("input_file")
        expect(JSON.stringify(requests[0])).toContain("Pecahan senilai adalah pecahan")

        const bucket = await generating.getR2Bucket("FILES")
        await bucket.delete(`documents/user-workerd/${id}/original.pdf`)
        const missing = await generate()
        expect(missing.status).toBe(500)
        expect(requests).toHaveLength(1)
      } finally {
        await generating.dispose()
      }
    },
    120_000
  )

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
