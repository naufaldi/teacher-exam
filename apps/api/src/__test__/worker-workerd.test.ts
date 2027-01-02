import type { Miniflare } from "miniflare"
import { readFileSync } from "node:fs"
import { connect } from "node:net"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { dryRunWorker, seedDevGuru, startWorker, workerVars } from "./fixtures/workerd"

const origin = "http://localhost:8787"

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

const MAX_PDF_BYTES = 10 * 1024 * 1024
const tooLargeBody = { error: "Ukuran PDF maksimal 10 MB." }

async function pdfOfExactSize(size: number): Promise<Uint8Array> {
  let padding = size
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = await PDFDocument.create()
    doc.addPage()
    doc.context.register(doc.context.stream(new Uint8Array(padding)))
    const bytes = await doc.save({ useObjectStreams: false })
    if (bytes.length === size) return bytes
    padding += size - bytes.length
  }
  throw new Error(`could not build a PDF of exactly ${size} bytes`)
}

async function multipart(bytes: Uint8Array, name = "materi.pdf"): Promise<{ contentType: string; body: Uint8Array }> {
  const form = new FormData()
  form.append("file", new File([bytes], name, { type: "application/pdf" }))
  const encoded = new Response(form)
  return { contentType: encoded.headers.get("content-type")!, body: new Uint8Array(await encoded.arrayBuffer()) }
}

function neverEndingAfter(prefix: Uint8Array, filler: number): ReadableStream<Uint8Array> {
  let sent = false
  return new ReadableStream({
    pull(controller) {
      if (sent) return new Promise(() => undefined)
      sent = true
      controller.enqueue(prefix)
      controller.enqueue(new Uint8Array(filler))
      return undefined
    }
  })
}

/** Declares the whole body, sends only the first half, then drops the connection. */
async function disconnectMidUpload(
  mf: Miniflare,
  headers: Record<string, string>,
  body: Uint8Array
): Promise<void> {
  const { hostname, port } = await mf.ready
  const socket = connect(Number(port), hostname)
  socket.on("error", () => undefined)
  const head = Object.entries({ host: "localhost:8787", ...headers, "content-length": String(body.length) })
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join("")
  await new Promise<void>((resolve) => {
    socket.write(`POST /api/pdf-uploads HTTP/1.1\r\n${head}\r\n`)
    socket.write(body.subarray(0, body.length / 2), () => resolve())
  })
  await delay(300)
  socket.destroy()
}

async function storedPdfKeys(mf: Miniflare): Promise<Array<string>> {
  const listed = await (await mf.getR2Bucket("FILES")).list({ prefix: "documents/user-workerd/" })
  return listed.objects.map((object) => object.key)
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

  test("duplicates and reuses a 50-question sheet on D1", async () => {
    const cookie = await devLoginCookie(mf)
    const db = await mf.getD1Database("DB")
    await db.batch([
      db.prepare(
        "INSERT INTO exams (id, user_id, title, grade, difficulty, status, banked_at) VALUES ('big', 'user-workerd', 'Big', 5, 'sedang', 'final', 1000)"
      ),
      db.prepare(
        `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 50)
         INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, status)
         SELECT 'big-' || i, 'big', i, 'Soal ' || i, '1', '2', '3', '4', 'a', 'accepted' FROM n`
      )
    ])
    const headers = { cookie, origin, "content-type": "application/json" }
    const duplicated = await mf.dispatchFetch(`${origin}/api/exams/big/duplicate`, { method: "POST", headers })
    expect(duplicated.status).toBe(201)
    expect((await duplicated.json() as { questions: Array<unknown> }).questions).toHaveLength(50)

    const reused = await mf.dispatchFetch(`${origin}/api/bank/use-sheet`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sourceExamId: "big" })
    })
    expect(reused.status).toBe(201)
    const { examId } = await reused.json() as { examId: string }
    expect(await db.prepare("SELECT count(*) FROM questions WHERE exam_id = ?").bind(examId).first("count(*)"))
      .toBe(50)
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

  test("accepts a PDF of exactly 10 MB and stores every byte", async () => {
    const cookie = await devLoginCookie(mf)
    const pdf = await pdfOfExactSize(MAX_PDF_BYTES)
    const { body, contentType } = await multipart(pdf, "batas.pdf")
    const upload = await mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
      method: "POST",
      headers: { cookie, origin, "content-type": contentType },
      body
    })
    expect(upload.status).toBe(201)
    const created = await upload.json() as { id: string }
    const stored = await (await mf.getR2Bucket("FILES")).get(`documents/user-workerd/${created.id}/original.pdf`)
    expect(stored!.size).toBe(MAX_PDF_BYTES)
    expect(Buffer.from(await stored!.arrayBuffer()).equals(Buffer.from(pdf))).toBe(true)
  }, 60_000)

  test("rejects a PDF one byte over 10 MB without storing it", async () => {
    const cookie = await devLoginCookie(mf)
    const before = await storedPdfKeys(mf)
    const { body, contentType } = await multipart(await pdfOfExactSize(MAX_PDF_BYTES + 1))
    const upload = await mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
      method: "POST",
      headers: { cookie, origin, "content-type": contentType },
      body
    })
    expect(upload.status).toBe(413)
    expect(await upload.json()).toEqual(tooLargeBody)
    expect(await storedPdfKeys(mf)).toEqual(before)
  }, 60_000)

  test("rejects an oversized upload without a Content-Length once it passes the limit", async () => {
    const cookie = await devLoginCookie(mf)
    const before = await storedPdfKeys(mf)
    const { body, contentType } = await multipart(new Uint8Array(0))
    const head = body.subarray(0, Buffer.from(body).indexOf("\r\n\r\n") + 4)
    const upload = await mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
      method: "POST",
      headers: { cookie, origin, "content-type": contentType },
      body: neverEndingAfter(head, MAX_PDF_BYTES + 128 * 1024),
      duplex: "half"
    })
    expect(upload.status).toBe(413)
    expect(await upload.json()).toEqual(tooLargeBody)
    expect(await storedPdfKeys(mf)).toEqual(before)
  }, 20_000)

  test("rejects an upload whose Content-Length is over the limit before reading the body", async () => {
    const cookie = await devLoginCookie(mf)
    const { contentType } = await multipart(new Uint8Array(0))
    const upload = await mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
      method: "POST",
      headers: { cookie, origin, "content-type": contentType, "content-length": String(50 * 1024 * 1024) },
      body: neverEndingAfter(new Uint8Array(0), 1024),
      duplex: "half"
    })
    expect(upload.status).toBe(413)
    expect(await upload.json()).toEqual(tooLargeBody)
  }, 20_000)

  test("keeps rejecting malformed upload bodies as before", async () => {
    const cookie = await devLoginCookie(mf)
    const post = (headers: Record<string, string>, body?: BodyInit) =>
      mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
        method: "POST",
        headers: { cookie, origin, ...headers },
        ...(body === undefined ? {} : { body })
      })

    const notMultipart = await post({ "content-type": "application/pdf" }, "%PDF-1.4")
    expect(notMultipart.status).toBe(400)
    expect(await notMultipart.json()).toEqual({ error: "Invalid multipart body" })

    const form = new FormData()
    form.append("judul", "materi")
    const encoded = new Response(form)
    const noFile = await post(
      { "content-type": encoded.headers.get("content-type")! },
      await encoded.arrayBuffer()
    )
    expect(noFile.status).toBe(400)
    expect(await noFile.json()).toEqual({ error: "Field file wajib berisi PDF." })

    const empty = await post({ "content-type": "multipart/form-data; boundary=kosong" })
    expect(empty.status).toBe(400)
    expect(await empty.json()).toEqual({ error: "Invalid multipart body" })
  })

  describe("PDF uploads from a separate isolate", () => {
    let uploads: Miniflare

    beforeAll(async () => {
      uploads = startWorker(out)
      await seedDevGuru(uploads)
    }, 60_000)

    afterAll(async () => {
      await uploads?.dispose()
    })

    test(
      "stores each of four concurrent near-limit uploads intact, also after clients disconnect mid-upload",
      async () => {
        const cookie = await devLoginCookie(uploads)
        const before = await storedPdfKeys(uploads)
        const abandoned = await multipart(await pdfOfExactSize(MAX_PDF_BYTES))
        await Promise.all(
          Array.from(
            { length: 3 },
            () =>
              disconnectMidUpload(uploads, { cookie, origin, "content-type": abandoned.contentType }, abandoned.body)
          )
        )
        expect(await storedPdfKeys(uploads)).toEqual(before)

        const pdfs = await Promise.all([1, 2, 3, 4].map((n) => pdfOfExactSize(MAX_PDF_BYTES - n)))
        const responses = await Promise.all(pdfs.map(async (pdf, index) => {
          const { body, contentType } = await multipart(pdf, `serentak-${index}.pdf`)
          const response = await uploads.dispatchFetch(`${origin}/api/pdf-uploads`, {
            method: "POST",
            headers: { cookie, origin, "content-type": contentType },
            body
          })
          return { status: response.status, created: await response.json() as { id: string; filename: string } }
        }))

        expect(responses.map((upload) => upload.status)).toEqual([201, 201, 201, 201])
        const bucket = await uploads.getR2Bucket("FILES")
        for (const [index, { created }] of responses.entries()) {
          expect(created.filename).toBe(`serentak-${index}.pdf`)
          const stored = await bucket.get(`documents/user-workerd/${created.id}/original.pdf`)
          expect(Buffer.from(await stored!.arrayBuffer()).equals(Buffer.from(pdfs[index]!))).toBe(true)
        }
      },
      60_000
    )

    test.each([
      ["Materi Pecahan 数学 100%.pdf", "Materi Pecahan 数学 100%.pdf"],
      ["bab \"satu\".pdf", "bab %22satu%22.pdf"]
    ])("keeps the stored filename for %j as before", async (sent, expected) => {
      const cookie = await devLoginCookie(uploads)
      const pdf = readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf"))
      const { body, contentType } = await multipart(pdf, sent)
      const upload = await uploads.dispatchFetch(`${origin}/api/pdf-uploads`, {
        method: "POST",
        headers: { cookie, origin, "content-type": contentType },
        body
      })
      expect(upload.status).toBe(201)
      const created = await upload.json() as { id: string; filename: string }
      expect(created.filename).toBe(expected)
      const stored = await (await uploads.getR2Bucket("FILES")).get(`documents/user-workerd/${created.id}/original.pdf`)
      expect(Buffer.from(await stored!.arrayBuffer()).equals(pdf)).toBe(true)
    })

    test("reads the first file when a form carries extra fields", async () => {
      const cookie = await devLoginCookie(uploads)
      const pdf = readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf"))
      const form = new FormData()
      form.append("judul", "materi")
      form.append("file", new File([pdf], "pertama.pdf", { type: "application/pdf" }))
      form.append("file", new File(["bukan"], "kedua.txt", { type: "text/plain" }))
      const encoded = new Response(form)
      const upload = await uploads.dispatchFetch(`${origin}/api/pdf-uploads`, {
        method: "POST",
        headers: { cookie, origin, "content-type": encoded.headers.get("content-type")! },
        body: await encoded.arrayBuffer()
      })
      expect(upload.status).toBe(201)
      expect(await upload.json()).toMatchObject({ filename: "pertama.pdf" })
    })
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
