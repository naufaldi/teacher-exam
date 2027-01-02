import type { Miniflare } from "miniflare"
import { readFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"
import { dryRunWorker, repoRoot, seedDevGuru, startWorker, workerVars } from "./fixtures/workerd"

const origin = "http://localhost:8787"
const QUESTION_MARKER = "Soal sintetis outcome"
const TOPIC = "Pecahan Sintetis"

type AiMode = "complete" | "partial" | "broken"
let aiMode: AiMode = "complete"

function fakeQuestions(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    _tag: "mcq_single",
    number: index + 1,
    text: `${QUESTION_MARKER} nomor ${index + 1}`,
    topic: TOPIC,
    difficulty: "sedang",
    cognitive_level: "C2",
    option_a: "1",
    option_b: "2",
    option_c: "3",
    option_d: "4",
    correct_answer: "a"
  }))
}

function startFakeOpenAi(): Promise<Server> {
  const server = createServer((request, response) => {
    let body = ""
    request.on("data", (chunk) => (body += chunk))
    request.on("end", () => {
      if (aiMode === "broken") {
        response.writeHead(500, { "content-type": "application/json" })
        response.end(JSON.stringify({ error: { message: "synthetic provider outage" } }))
        return
      }
      const questions = fakeQuestions(aiMode !== "partial" ? 5 : body.includes("rencana_soal") ? 0 : 4)
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ questions }) }] }],
        usage: { input_tokens: 11, output_tokens: 7, total_tokens: 18 }
      }))
    })
  })
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)))
}

type OutcomeRow = {
  id: string
  mode: string
  status: string
  failure_stage: string | null
  questions_target: number
  questions_count: number | null
  retry_count: number
  duration_ms: number | null
  queue_wait_ms: number | null
}

const generateBody = {
  subject: "matematika",
  grade: 5,
  difficulty: "sedang",
  topics: [TOPIC],
  reviewMode: "fast",
  totalSoal: 5
}

describe("generation outcomes in the Worker bundle", () => {
  let out: string
  let mf: Miniflare
  let ai: Server
  let cookie: string

  async function freshWorker(): Promise<void> {
    await mf?.dispose()
    const port = (ai.address() as AddressInfo).port
    mf = startWorker(out, { vars: { ...workerVars, OPENAI_BASE_URL: `http://127.0.0.1:${port}/v1` } })
    await seedDevGuru(mf)
    const login = await mf.dispatchFetch(`${origin}/api/dev/login`, { method: "POST", headers: { origin } })
    expect(login.status).toBe(200)
    cookie = login.headers.get("set-cookie")!.split(";")[0]!
  }

  async function generate(body: Record<string, unknown>): Promise<Response> {
    return mf.dispatchFetch(`${origin}/api/ai/generate`, {
      method: "POST",
      headers: { cookie, origin, "content-type": "application/json" },
      body: JSON.stringify(body)
    })
  }

  async function outcomes(): Promise<Array<OutcomeRow>> {
    const db = await mf.getD1Database("DB")
    const { results } = await db.prepare("SELECT * FROM generation_outcomes ORDER BY created_at, id").all<OutcomeRow>()
    return results
  }

  async function runScheduled(): Promise<void> {
    const worker = await mf.getWorker()
    await worker.scheduled({ cron: "* * * * *" })
  }

  beforeAll(async () => {
    out = dryRunWorker({ nodeEnv: "development" }).out
    ai = await startFakeOpenAi()
  }, 180_000)

  beforeEach(async () => {
    aiMode = "complete"
    await freshWorker()
  }, 60_000)

  afterAll(async () => {
    await mf?.dispose()
    await new Promise((resolve) => ai?.close(resolve))
  })

  test("records one success row for a direct generation", async () => {
    const response = await generate(generateBody)
    expect(response.status).toBe(201)
    const rows = await outcomes()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      mode: "direct",
      status: "success",
      failure_stage: null,
      questions_target: 5,
      questions_count: 5,
      retry_count: 0
    })
    expect(rows[0]!.duration_ms).toBeGreaterThanOrEqual(0)
  })

  test("records a partial outcome when some questions could not be generated", async () => {
    aiMode = "partial"
    const response = await generate(generateBody)
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ generationIncomplete: true, failedQuestionNumbers: [5] })
    const rows = await outcomes()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ mode: "direct", status: "partial", questions_target: 5, questions_count: 4 })
  })

  test("records a failed row at the AI stage when the provider breaks", async () => {
    aiMode = "broken"
    const response = await generate(generateBody)
    expect(response.status).toBeGreaterThanOrEqual(500)
    const rows = await outcomes()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ mode: "direct", status: "failed", failure_stage: "ai", questions_count: null })
  })

  test("records a failed row at the validation stage when the request cannot be prepared", async () => {
    const response = await generate({ ...generateBody, sourceMode: "pdf_guru" })
    expect(response.status).toBe(400)
    const rows = await outcomes()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: "failed", failure_stage: "validation" })
  })

  test("tracks a queued job as one row from accepted to success", async () => {
    const response = await generate({ ...generateBody, asyncJob: true })
    expect(response.status).toBe(202)
    const { jobId } = await response.json() as { jobId: string }
    expect(await outcomes()).toMatchObject([{ id: jobId, mode: "queued", status: "queued", retry_count: 0 }])

    await runScheduled()

    const rows = await outcomes()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: jobId, mode: "queued", status: "success", questions_count: 5 })
    expect(rows[0]!.queue_wait_ms).toBeGreaterThanOrEqual(0)
    expect(rows[0]!.duration_ms).toBeGreaterThanOrEqual(0)
  })

  test("counts a reclaimed job retry on the same row, then fails it at the timeout stage", async () => {
    const response = await generate({ ...generateBody, asyncJob: true })
    const { jobId } = await response.json() as { jobId: string }
    const db = await mf.getD1Database("DB")
    const stale = Date.now() - 2 * 60 * 60 * 1000
    const strandWorker = (id: string) =>
      db.prepare("UPDATE generation_outcomes SET status = 'running', started_at = ? WHERE id = ?").bind(stale, id).run()
    await db.prepare("UPDATE generation_jobs SET status = 'running', started_at = ? WHERE id = ?").bind(stale, jobId)
      .run()
    await strandWorker(jobId)

    aiMode = "broken"
    await runScheduled()
    let rows = await outcomes()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: jobId, status: "failed", failure_stage: "ai", retry_count: 1 })

    const second = await generate({ ...generateBody, asyncJob: true })
    const { jobId: secondId } = await second.json() as { jobId: string }
    await db.prepare(
      "UPDATE generation_jobs SET status = 'running', started_at = ?, input_json = json_set(input_json, '$.reclaimCount', 1) WHERE id = ?"
    ).bind(stale, secondId).run()
    await strandWorker(secondId)
    await runScheduled()
    rows = await outcomes()
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.id === secondId)).toMatchObject({ status: "failed", failure_stage: "timeout" })
  })

  test("never stores teacher identity, topics, question text, prompts or raw errors", async () => {
    await generate(generateBody)
    aiMode = "broken"
    await generate(generateBody)
    const db = await mf.getD1Database("DB")
    const { results } = await db.prepare("SELECT * FROM generation_outcomes").all()
    const dump = JSON.stringify(results)
    expect(results).toHaveLength(2)
    for (
      const forbidden of [
        QUESTION_MARKER,
        TOPIC,
        "synthetic provider outage",
        "user-workerd",
        workerVars["DEV_AUTH_EMAIL"]!
      ]
    ) {
      expect(dump).not.toContain(forbidden)
    }
    const { results: columns } = await db.prepare("SELECT name FROM pragma_table_info('generation_outcomes')").all<
      { name: string }
    >()
    expect(columns.map((column) => column.name)).not.toEqual(expect.arrayContaining(["user_id"]))
  })

  test("keeps generating when the outcome table is unavailable", async () => {
    const db = await mf.getD1Database("DB")
    await db.prepare("DROP TABLE generation_outcomes").run()

    const direct = await generate(generateBody)
    expect(direct.status).toBe(201)
    expect((await direct.json() as { questions: Array<unknown> }).questions).toHaveLength(5)

    const queued = await generate({ ...generateBody, asyncJob: true })
    expect(queued.status).toBe(202)
    const { jobId } = await queued.json() as { jobId: string }
    await runScheduled()
    const job = await db.prepare("SELECT status FROM generation_jobs WHERE id = ?").bind(jobId).first<
      { status: string }
    >()
    expect(job?.status).toBe("completed")
  })

  test("drops outcome rows past the retention window on the scheduled run", async () => {
    await generate(generateBody)
    const db = await mf.getD1Database("DB")
    const old = Date.now() - 91 * 24 * 60 * 60 * 1000
    await db.prepare(
      "INSERT INTO generation_outcomes (id, mode, status, questions_target, retry_count, created_at) VALUES ('old-attempt', 'direct', 'success', 5, 0, ?)"
    ).bind(old).run()

    await runScheduled()

    const ids = (await outcomes()).map((row) => row.id)
    expect(ids).not.toContain("old-attempt")
    expect(ids).toHaveLength(1)
  })

  test("the query guide's SQL returns attempt counts and failure rates from synthetic rows", async () => {
    await generate(generateBody)
    aiMode = "partial"
    await generate(generateBody)
    aiMode = "broken"
    await generate(generateBody)
    await generate({ ...generateBody, sourceMode: "pdf_guru" })

    const guide = readFileSync(join(repoRoot, "docs/ops/GENERATION-OUTCOMES.md"), "utf8")
    const queries = [...guide.matchAll(/```sql\n([\s\S]*?)```/g)].map((match) => match[1]!.trim())
    expect(queries.length).toBeGreaterThanOrEqual(3)
    const db = await mf.getD1Database("DB")
    const answers = []
    for (const query of queries) answers.push((await db.prepare(query).all()).results)

    expect(answers[0]).toEqual([
      expect.objectContaining({ attempts: 4, succeeded: 1, partial: 1, failed: 2, failure_rate_pct: 50 })
    ])
    expect(answers[1]).toEqual(expect.arrayContaining([
      expect.objectContaining({ failure_stage: "ai", failures: 1 }),
      expect.objectContaining({ failure_stage: "validation", failures: 1 })
    ]))
  })
})
