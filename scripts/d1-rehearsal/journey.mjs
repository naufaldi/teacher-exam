// Drives the Worker that run.sh started (wrangler dev, local D1 + R2) through the teacher and student
// flows on top of the imported synthetic data. Every step asserts an observable result and the summary is
// written to <work>/journey.json.
// Usage: node scripts/d1-rehearsal/journey.mjs <base-url> <work-dir>
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const [base, work] = process.argv.slice(2)
const finalExamId = "10000000-0000-4000-8000-000000000001"
const draftExamId = "10000000-0000-4000-8000-000000000002"
const classId = "20000000-0000-4000-8000-000000000001"
const steps = []
let cookie = ""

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

  await step("imported teacher signs in (dev login, local only)", async () => {
    const response = await call("POST", "/api/dev/login", { auth: false })
    cookie = response.headers.get("set-cookie").split(";")[0]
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

  await step("super admin vs teacher access", async () => {
    const adminEmail = process.env["REHEARSAL_ADMIN_EMAIL"]
    const adminPassword = process.env["REHEARSAL_ADMIN_PASSWORD"]
    assert.ok(adminEmail && adminPassword, "REHEARSAL_ADMIN_EMAIL and REHEARSAL_ADMIN_PASSWORD are required")
    await call("GET", "/api/admin/overview", { auth: false, expect: 401 })
    await call("GET", "/api/admin/overview", { expect: 403 })
    await call("GET", "/api/admin/users", { expect: 403 })

    const signIn = await call("POST", "/api/auth/sign-in/email", {
      auth: false,
      body: { email: adminEmail, password: adminPassword }
    })
    const teacherCookie = cookie
    cookie = signIn.headers.get("set-cookie").split(";")[0]
    try {
      await call("GET", "/api/admin/overview")
      const users = (await (await call("GET", "/api/admin/users")).json()).items
      const emails = users.map((user) => user.email).sort()
      assert.deepEqual(emails, [adminEmail, "rehearsal.guru@example.test"].sort())
      const exams = JSON.stringify(await (await call("GET", "/api/admin/exams")).json())
      assert.ok(exams.includes(finalExamId), "admin sees the teacher's imported exam")
      const audit = (await (await call("GET", "/api/admin/audit")).json()).items
      await call("GET", "/api/admin/templates?offset=0")
      assert.equal(audit.filter((entry) => entry.action === "super_admin.bootstrap").length, 1)
      await call("POST", "/api/admin/users/u-other/delete", { body: { confirm: adminEmail }, expect: 409 })
      return { adminSees: { users: users.length } }
    } finally {
      cookie = teacherCookie
    }
  })
} finally {
  writeFileSync(join(work, "journey.json"), JSON.stringify({ base, steps }, null, 2))
}
console.log(`journey ok: ${steps.length} steps`)
