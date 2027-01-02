// Drives the Worker that run.sh started (wrangler dev, local D1 + R2) through the teacher and student
// flows on top of the imported synthetic data. Every step asserts an observable result and the summary is
// written to <work>/journey.json.
// Usage: node scripts/d1-rehearsal/journey.mjs <base-url> <work-dir>
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"

const require = createRequire(new URL("../../apps/api/package.json", import.meta.url))
const { makeSignature } = await import(require.resolve("better-auth/crypto"))

const [base, work] = process.argv.slice(2)
const finalExamId = "10000000-0000-4000-8000-000000000001"
const draftExamId = "10000000-0000-4000-8000-000000000002"
const largeExamId = "10000000-0000-4000-8000-000000000025"
const classId = "20000000-0000-4000-8000-000000000001"
const steps = []
let cookie = ""

function env(name) {
  const value = process.env[name]
  assert.ok(value, `${name} is required`)
  return value
}

// Teachers sign in with Google, which a local rehearsal cannot reach, so the journey reuses the imported
// teacher sessions and signs their tokens the way better-auth does.
async function sessionCookie(token) {
  const signed = `${token}.${await makeSignature(token, env("REHEARSAL_SESSION_SECRET"))}`
  return `better-auth.session_token=${encodeURIComponent(signed)}`
}

async function call(method, path, { auth = true, body, expect = 200, form } = {}) {
  const headers = { origin: base }
  if (auth && cookie) headers.cookie = cookie
  let payload
  if (form) {
    const encoded = new Response(form)
    headers["content-type"] = encoded.headers.get("content-type")
    payload = await encoded.arrayBuffer()
  } else if (body !== undefined) {
    headers["content-type"] = "application/json"
    payload = JSON.stringify(body)
  }
  const response = await fetch(`${base}${path}`, { method, headers, body: payload })
  if (response.status !== expect) {
    throw new Error(`${method} ${path}: expected ${expect}, got ${response.status} ${await response.text()}`)
  }
  return response
}

async function step(name, run) {
  const started = Date.now()
  const detail = await run()
  steps.push({ step: name, ok: true, ms: Date.now() - started, ...(detail === undefined ? {} : { detail }) })
  console.log(`ok  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`)
}

try {
  await step("health pings D1", async () => {
    const body = await (await call("GET", "/api/health", { auth: false })).json()
    assert.equal(body.status, "ok")
  })

  await step("protected route refuses an anonymous request", async () => {
    await call("GET", "/api/exams", { auth: false, expect: 401 })
  })

  await step("dev login and teacher passwords stay closed with dev auth off", async () => {
    const devLogin = await fetch(`${base}/api/dev/login`, { method: "POST", headers: { origin: base } })
    assert.ok(devLogin.status === 403 || devLogin.status === 404, `dev login answered ${devLogin.status}`)
    const response = await call("POST", "/api/auth/sign-in/email", {
      auth: false,
      body: { email: env("REHEARSAL_GURU_EMAIL"), password: env("REHEARSAL_GURU_PASSWORD") },
      expect: 401
    })
    assert.equal((await response.json()).code, "INVALID_EMAIL_OR_PASSWORD")
    assert.equal(response.headers.get("set-cookie"), null)
    return { devLogin: devLogin.status }
  })

  await step("imported teacher keeps the session from Google sign-in", async () => {
    cookie = await sessionCookie("synthetic-guru-session-token")
    const me = await (await call("GET", "/api/me")).json()
    assert.equal(me.id, "u-guru")
    assert.equal(me.username, "guru.rehearsal")
    assert.deepEqual(me.gradesTaught, [5])
    return { user: me.id }
  })

  await step("imported exams, questions, share page and results are served", async () => {
    const exams = await (await call("GET", "/api/exams")).json()
    assert.deepEqual(exams.map((exam) => exam.id).sort(), [finalExamId, draftExamId])
    const exam = await (await call("GET", `/api/exams/${finalExamId}`)).json()
    assert.equal(exam.questions.length, 5)
    assert.equal(exam.questions[4].text, "Tulis \"setengah\" sebagai pecahan.\nPilih satu.")
    const shared = await (await call("GET", "/api/public/exams/rehearsal-pecahan", { auth: false })).json()
    assert.equal(shared.title, "Ulangan Pecahan Kelas 5")
    const results = await (await call("GET", `/api/exams/${finalExamId}/results`)).json()
    const imported = JSON.stringify(results)
    assert.ok(imported.includes("Ani O'Hara") && imported.includes("\"score\":80"), imported)
    return { exams: exams.length, questions: exam.questions.length }
  })

  await step("curriculum catalog offers Matematika kelas 5", async () => {
    const catalog = await (await call("GET", "/api/curriculum/catalog")).json()
    const grade = catalog.find((subject) => subject.key === "matematika").grades.find((entry) => entry.grade === 5)
    assert.equal(grade.availability, "ready")
  })

  let generatedId = ""
  await step("AI generation runs through the provider path (local fake OpenAI, no paid call)", async () => {
    const exam = await (await call("POST", "/api/ai/generate", {
      expect: 201,
      body: {
        subject: "matematika",
        grade: 5,
        difficulty: "sedang",
        topics: ["Pecahan"],
        reviewMode: "fast",
        totalSoal: 5
      }
    })).json()
    generatedId = exam.id
    const stored = await (await call("GET", `/api/exams/${generatedId}`)).json()
    assert.equal(stored.questions.length, 5)
    assert.match(stored.questions[0].text, /^Soal latihan Pecahan nomor 1/)
    const requests = readFileSync(join(work, "fake-openai.jsonl"), "utf8").trim().split("\n").map((line) =>
      JSON.parse(line)
    )
    assert.ok(requests.some((r) => r.url === "/v1/responses" && r.bearer && r.schemaName === "exam_questions"))
    return { exam: generatedId, providerRequests: requests.length }
  })

  await step("queued generation job completes from the scheduled handler", async () => {
    const response = await call("POST", "/api/ai/generate", {
      expect: 202,
      body: {
        subject: "matematika",
        grade: 5,
        difficulty: "mudah",
        topics: ["Pecahan"],
        reviewMode: "fast",
        totalSoal: 5,
        asyncJob: true
      }
    })
    const queued = await response.json()
    const examId = queued.id ?? queued.examId
    assert.ok(examId, JSON.stringify(queued))
    let questions = 0
    for (let attempt = 0; attempt < 20 && questions < 5; attempt++) {
      await fetch(`${base}/cdn-cgi/handler/scheduled`)
      questions = (await (await call("GET", `/api/exams/${examId}`)).json()).questions.length
      if (questions < 5) await new Promise((resolve) => setTimeout(resolve, 500))
    }
    assert.equal(questions, 5)
    return { exam: examId }
  })

  let authoredId = ""
  await step("teacher authoring: duplicate, edit a question, finalize", async () => {
    const copy = await (await call("POST", `/api/exams/${finalExamId}/duplicate`, { expect: 201 })).json()
    authoredId = copy.id
    const draft = await (await call("GET", `/api/exams/${authoredId}`)).json()
    assert.equal(draft.status, "draft")
    const first = draft.questions[0]
    await call("PATCH", `/api/questions/${first.id}`, {
      body: { _tag: "mcq_single", text: "Berapa 1/2 + 1/4? (diedit di D1)", options: first.options, correct: "a" }
    })
    const finalized = await (await call("POST", `/api/exams/${authoredId}/finalize`)).json()
    assert.equal(finalized.status, "final")
    const reread = await (await call("GET", `/api/exams/${authoredId}`)).json()
    assert.equal(reread.questions[0].text, "Berapa 1/2 + 1/4? (diedit di D1)")
    return { exam: authoredId }
  })

  await step("a 25-question sheet copies in one D1 batch", async () => {
    const teacherCookie = cookie
    cookie = await sessionCookie("synthetic-session-token")
    try {
      const copy = await (await call("POST", `/api/exams/${largeExamId}/duplicate`, { expect: 201 })).json()
      const stored = await (await call("GET", `/api/exams/${copy.id}`)).json()
      assert.equal(stored.status, "draft")
      assert.deepEqual(stored.questions.map((q) => q.number), Array.from({ length: 25 }, (_, i) => i + 1))
      return { exam: copy.id, questions: stored.questions.length }
    } finally {
      cookie = teacherCookie
    }
  })

  await step("class roster grows on the imported class", async () => {
    await call("POST", `/api/classes/${classId}/students`, {
      expect: 201,
      body: { students: [{ name: "Dewi Baru", identifier: "NIS-004" }] }
    })
    const students = await (await call("GET", `/api/classes/${classId}/students`)).json()
    assert.equal(students.length, 4)
  })

  let session
  await step("student delivery: schedule, join, save, submit", async () => {
    const now = Date.now()
    session = await (await call("POST", `/api/exams/${authoredId}/sessions`, {
      expect: 201,
      body: {
        classId,
        opensAt: new Date(now - 60_000).toISOString(),
        closesAt: new Date(now + 3_600_000).toISOString(),
        durationMinutes: 30
      }
    })).json()
    const detail = await (await call("GET", `/api/sessions/${session.sessionCode}`, { auth: false })).json()
    assert.equal(detail.questions.length, 5)
    assert.ok(!JSON.stringify(detail).includes("\"correct\""), "public session must not leak answers")
    const attempt = await (await call("POST", `/api/sessions/${session.sessionCode}/start`, {
      auth: false,
      expect: 201,
      body: { studentName: "Dewi Baru", identifier: "NIS-004" }
    })).json()
    const answers = Object.fromEntries(detail.questions.map((q) => [q.id, { _tag: "mcq_single", answer: "a" }]))
    await call("PUT", `/api/sessions/${session.sessionCode}/answers`, {
      auth: false,
      body: { token: attempt.token, answers }
    })
    await call("POST", `/api/sessions/${session.sessionCode}/submit`, {
      auth: false,
      body: { token: attempt.token, answers }
    })
    return { session: session.sessionCode }
  })

  await step("grading: auto-grade and read results", async () => {
    const graded = await (await call("POST", `/api/sessions/${session.id}/grade`)).json()
    assert.equal(graded.gradedCount, 1)
    const results = await (await call("GET", `/api/sessions/${session.id}/results`)).json()
    assert.equal(results.results.length, 1)
    assert.equal(results.results[0].correctCount, 2)
    assert.equal(results.results[0].totalCount, 5)
    assert.equal(results.results[0].score, 40)
    return { score: results.results[0].score }
  })

  await step("export: DOCX and PDF (local Browser Run)", async () => {
    const docx = await call("GET", `/api/exams/${authoredId}/export?format=docx`)
    assert.match(docx.headers.get("content-type"), /wordprocessingml/)
    const pdf = await call("GET", `/api/exams/${authoredId}/export?format=pdf`)
    const bytes = Buffer.from(await pdf.arrayBuffer())
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-")
    return { docxBytes: (await docx.arrayBuffer()).byteLength, pdfBytes: bytes.length }
  })

  await step("storage and jobs: PDF upload to R2, ingest reaches ready", async () => {
    const form = new FormData()
    const pdf = readFileSync(new URL("../../apps/api/src/__test__/fixtures/sample-worksheet.pdf", import.meta.url))
    form.append("file", new File([pdf], "materi.pdf", { type: "application/pdf" }))
    const upload = await (await call("POST", "/api/pdf-uploads", { form, expect: 201 })).json()
    await fetch(`${base}/cdn-cgi/handler/scheduled`)
    let status = ""
    for (let attempt = 0; attempt < 20 && status !== "ready"; attempt++) {
      status = (await (await call("GET", `/api/pdf-uploads/${upload.id}`)).json()).status
      if (status === "failed") throw new Error("ingest failed")
      if (status !== "ready") await new Promise((resolve) => setTimeout(resolve, 500))
    }
    assert.equal(status, "ready")
    return { upload: upload.id }
  })

  await step("password super admin vs Google teachers", async () => {
    const adminEmail = env("REHEARSAL_ADMIN_EMAIL")
    const adminPassword = env("REHEARSAL_ADMIN_PASSWORD")
    const teacherCookie = cookie
    await call("GET", "/api/admin/overview", { auth: false, expect: 401 })
    await call("GET", "/api/admin/overview", { expect: 403 })
    await call("GET", "/api/admin/users", { expect: 403 })
    cookie = await sessionCookie("synthetic-session-token")
    await call("GET", "/api/admin/overview", { expect: 403 })

    const wrong = await call("POST", "/api/auth/sign-in/email", {
      auth: false,
      body: { email: adminEmail, password: `${adminPassword}-wrong` },
      expect: 401
    })
    assert.equal((await wrong.json()).code, "INVALID_EMAIL_OR_PASSWORD")

    const signIn = await call("POST", "/api/auth/sign-in/email", {
      auth: false,
      body: { email: adminEmail.toUpperCase(), password: adminPassword }
    })
    cookie = signIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ")
    const adminCookie = cookie
    try {
      await call("GET", "/api/admin/overview")
      const users = (await (await call("GET", "/api/admin/users")).json()).items
      const emails = users.map((user) => user.email).sort()
      assert.deepEqual(emails, [adminEmail, env("REHEARSAL_GOOGLE_EMAIL"), env("REHEARSAL_GURU_EMAIL")].sort())
      const admin = users.find((user) => user.email === adminEmail)
      assert.deepEqual(admin.providers, ["credential"])
      const exams = JSON.stringify(await (await call("GET", "/api/admin/exams")).json())
      assert.ok(exams.includes(finalExamId), "admin sees the teacher's imported exam")
      const audit = (await (await call("GET", "/api/admin/audit")).json()).items
      await call("GET", "/api/admin/templates?offset=0")
      assert.equal(audit.filter((entry) => entry.action === "super_admin.bootstrap").length, 1)
      await call("POST", `/api/admin/users/${admin.id}/delete`, { body: { confirm: adminEmail }, expect: 409 })

      await call("POST", "/api/auth/sign-out", { body: {} })
      cookie = adminCookie
      await call("GET", "/api/admin/overview", { expect: 401 })

      // Earlier steps used 3 of the 5 password attempts allowed per client per minute. A parallel burst
      // must still let at most the remaining 2 through: the D1 counter cannot lose concurrent increments.
      const burst = await Promise.all(
        Array.from({ length: 12 }, (_, attempt) =>
          fetch(`${base}/api/auth/sign-in/email`, {
            method: "POST",
            headers: { origin: base, "content-type": "application/json" },
            body: JSON.stringify({ email: adminEmail, password: `${adminPassword}-guess-${attempt}` })
          }).then((response) => response.status))
      )
      const rejected = burst.filter((status) => status === 401).length
      const limited = burst.filter((status) => status === 429).length
      assert.equal(rejected + limited, burst.length, `unexpected statuses ${burst}`)
      assert.ok(rejected <= 2, `burst let ${rejected} password attempts through`)
      return { adminSees: { users: users.length }, burst: { rejected, limited } }
    } finally {
      cookie = teacherCookie
    }
  })
} finally {
  writeFileSync(join(work, "journey.json"), JSON.stringify({ base, steps }, null, 2))
}
console.log(`journey ok: ${steps.length} steps`)
