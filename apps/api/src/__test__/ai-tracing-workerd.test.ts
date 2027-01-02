import type { Miniflare } from "miniflare"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, expect, test, vi } from "vitest"
import { decodeOtlp, type ExportedSpan, openAiReply } from "./fixtures/otlp"
import { dryRunWorker, seedDevGuru, startWorker, workerVars } from "./fixtures/workerd"

const origin = "http://localhost:8787"
const body = {
  subject: "matematika",
  grade: 5,
  difficulty: "sedang",
  topics: ["Pecahan"],
  reviewMode: "fast",
  totalSoal: 5
}
const traces: Array<Array<ExportedSpan>> = []
let release = () => {}
let gate = Promise.resolve()
let mf: Miniflare
let cookie: string

beforeAll(async () => {
  mf = startWorker(dryRunWorker({ nodeEnv: "development" }).out, {
    vars: {
      ...workerVars,
      OPENAI_BASE_URL: "https://ai.test/v1",
      LANGFUSE_PUBLIC_KEY: "pk-test",
      LANGFUSE_SECRET_KEY: "sk-lf-test",
      LANGFUSE_BASE_URL: "https://lf.test"
    },
    outbound: async (request) => {
      if (new URL(request.url).pathname === "/api/public/otel/v1/traces") {
        const spans = decodeOtlp(await request.text())
        await gate
        traces.push(spans)
        return Response.json({})
      }
      if (JSON.parse(await request.text()).stream === true) {
        return new Response(
          [
            { type: "response.output_text.delta", delta: "Jawaban A" },
            {
              type: "response.completed",
              response: { status: "completed", usage: { input_tokens: 30, output_tokens: 20, total_tokens: 50 } }
            }
          ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } }
        )
      }
      const questions = Array.from({ length: 5 }, (_, i) => ({
        _tag: "mcq_single",
        number: i + 1,
        text: `Soal ${i + 1}`,
        topic: "Pecahan",
        difficulty: "sedang",
        cognitive_level: "C2",
        option_a: "1",
        option_b: "2",
        option_c: "3",
        option_d: "4",
        correct_answer: "a"
      }))
      return openAiReply(JSON.stringify({ questions }))
    }
  })
  await seedDevGuru(mf)
  const login = await mf.dispatchFetch(`${origin}/api/dev/login`, { method: "POST", headers: { origin } })
  cookie = login.headers.get("set-cookie")!.split(";")[0]!
}, 180_000)

afterAll(async () => {
  release()
  await mf?.dispose()
})

const generate = (extra = {}) =>
  mf.dispatchFetch(`${origin}/api/ai/generate`, {
    method: "POST",
    headers: { cookie, origin, "content-type": "application/json" },
    body: JSON.stringify({ ...body, ...extra })
  })

function expectGenerationTrace(spans: Array<ExportedSpan>, mode: string) {
  expect(spans.map((s) => s.name)).toEqual(
    expect.arrayContaining(["exam.generate", "model.generateObject", "parse", "retrieval", "quality"])
  )
  expect(new Set(spans.map((s) => s.traceId)).size).toBe(1)
  expect(spans[0]!.attrs).toMatchObject({ mode, outcome: "success" })
}

test("exports direct and queued generation traces from workerd after responding", async () => {
  gate = new Promise((resolve) => {
    release = resolve
  })
  expect((await generate()).status).toBe(201)
  expect(traces).toHaveLength(0)
  release()
  await vi.waitFor(() => expect(traces).toHaveLength(1), { timeout: 10_000 })
  expectGenerationTrace(traces[0]!, "direct")

  expect((await generate({ asyncJob: true })).status).toBe(202)
  await (await mf.getWorker()).scheduled({ cron: "* * * * *" })
  await vi.waitFor(() => expect(traces).toHaveLength(2), { timeout: 10_000 })
  expectGenerationTrace(traces[1]!, "queued")
}, 60_000)

test("exports a streamed discussion trace and keeps deleted questions' signals in workerd", async () => {
  const db = await mf.getD1Database("DB")
  const exam = await db.prepare("SELECT id FROM exams LIMIT 1").first("id")
  const question = await db.prepare("SELECT id FROM questions WHERE exam_id = ? LIMIT 1").bind(exam).first("id")
  const headers = { cookie, origin }
  expect((await mf.dispatchFetch(`${origin}/api/questions/${question}`, { method: "DELETE", headers })).status)
    .toBe(200)
  expect(
    await db.prepare("SELECT count(*) AS n FROM question_quality_events WHERE question_id = ?").bind(question)
      .first("n")
  ).toBe(2)

  await db.prepare("UPDATE exams SET status = 'final' WHERE id = ?").bind(exam).run()
  traces.length = 0
  const response = await mf.dispatchFetch(`${origin}/api/exams/${exam}/discussion`, { method: "POST", headers })
  expect(await response.text()).toContain("event: done")
  await vi.waitFor(() => expect(traces).toHaveLength(1), { timeout: 10_000 })
  expect(traces[0]!.map((s) => s.name)).toEqual(["exam.discussion", "model.streamText"])
  expect(traces[0]![1]!.attrs["gen_ai.usage.output_tokens"]).toBe(20)
}, 60_000)

test("retrieves from a PDF ingested during upload in workerd", async () => {
  const pdf = readFileSync(join(process.cwd(), "src/__test__/fixtures/sample-worksheet.pdf"))
  const form = new FormData()
  form.append("file", new File([new Uint8Array(pdf)], "materi.pdf", { type: "application/pdf" }))
  const encoded = new Response(form)
  const upload = await mf.dispatchFetch(`${origin}/api/pdf-uploads`, {
    method: "POST",
    headers: { cookie, origin, "content-type": encoded.headers.get("content-type")! },
    body: await encoded.arrayBuffer()
  })
  const { id, status } = await upload.json() as { id: string; status: string }
  expect(status).toBe("ready")
  traces.length = 0
  expect((await generate({ sourceMode: "combine", pdfUploadId: id })).status).toBe(201)
  await vi.waitFor(() => expect(traces).toHaveLength(1), { timeout: 10_000 })
  const retrieval = traces[0]!.find((s) => s.name === "retrieval")
  expect(retrieval?.attrs).toMatchObject({ source_mode: "combine", steps: expect.stringMatching(/pdf-(?!error)/) })
}, 60_000)
