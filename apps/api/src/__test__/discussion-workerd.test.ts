import type { Miniflare } from "miniflare"
import { afterAll, beforeAll, expect, test } from "vitest"
import { dryRunWorker, seedDevGuru, startWorker } from "./fixtures/workerd"

const origin = "http://localhost:8787"
let mf: Miniflare

beforeAll(async () => {
  const { out } = dryRunWorker({ nodeEnv: "development" })
  mf = startWorker(out, {
    outbound: () =>
      new Response(
        [
          { type: "response.output_text.delta", delta: "Jawaban A" },
          { type: "response.completed", response: { status: "completed" } }
        ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
        { headers: { "content-type": "text/event-stream" } }
      )
  })
  await seedDevGuru(mf)
}, 180_000)

afterAll(async () => {
  await mf?.dispose()
})

test("streams and stores pembahasan in workerd", async () => {
  const db = await mf.getD1Database("DB")
  await db.batch([
    db.prepare(
      "INSERT INTO exams (id, user_id, title, grade, difficulty, status, exam_type) VALUES ('e', 'user-workerd', 'Ujian', 5, 'sedang', 'final', 'formatif')"
    ),
    db.prepare(
      "INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer) VALUES ('q', 'e', 1, 'Luas?', '1', '2', '3', '4', 'a')"
    )
  ])
  const login = await mf.dispatchFetch(`${origin}/api/dev/login`, { method: "POST", headers: { origin } })
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!

  const response = await mf.dispatchFetch(`${origin}/api/exams/e/discussion`, {
    method: "POST",
    headers: { cookie, origin }
  })
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  expect(await response.text()).toContain("event: done")
  expect(await db.prepare("SELECT discussion_md FROM exams WHERE id = 'e'").first("discussion_md")).toBe("Jawaban A")
}, 60_000)
