import { Stream } from "effect"
import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { AiGenerationError } from "../../../errors"
import { buildHttpApiTestApp } from "../../../routes/__test__/http-api-setup"
import type { AiService } from "../../../services/AiService"

vi.mock("@teacher-exam/db", async () => ({ ...await import("@teacher-exam/db/schema"), db: {} }))

function setup(stream: Stream.Stream<string, AiGenerationError>, cleanup: (fn: () => void) => void) {
  const { close, layer, store } = makeSqliteD1Fixture()
  store.exec(`
    INSERT INTO exams (id, user_id, title, grade, difficulty, status, exam_type)
      VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'final', 'formatif');
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer)
      VALUES ('q', 'e', 1, 'Luas?', '154', '24', '11', '0', 'a');
  `)
  const app = buildHttpApiTestApp({
    userId: "teacher",
    dbLayer: layer,
    aiService: { streamDiscussion: () => stream } as unknown as AiService
  })
  cleanup(() => {
    void app.dispose()
    close()
  })
  return {
    request: () => app.request("/api/exams/e/discussion", { method: "POST" }),
    stored: () => store.prepare("SELECT discussion_md FROM exams WHERE id = 'e'").pluck().get()
  }
}

it("streams pembahasan as server-sent events and stores it before done", async ({ onTestFinished }) => {
  const { request, stored } = setup(Stream.make("Jawaban ", "A"), onTestFinished)
  const response = await request()
  expect(response.headers.get("content-type")).toContain("text/event-stream")

  const events = (await response.text()).trim().split("\n\n")
  expect(events.slice(0, 2)).toEqual([
    "event: chunk\ndata: {\"text\":\"Jawaban \"}",
    "event: chunk\ndata: {\"text\":\"A\"}"
  ])
  expect(events[2]).toMatch(/^event: done\n/)
  expect(JSON.parse(events[2]!.split("data: ")[1]!)).toMatchObject({ discussionMd: "Jawaban A" })
  expect(stored()).toBe("Jawaban A")
})

it("reports a mid-stream failure and stores nothing", async ({ onTestFinished }) => {
  const failing = Stream.concat(Stream.succeed("Jawa"), Stream.fail(new AiGenerationError({ cause: "putus" })))
  const { request, stored } = setup(failing, onTestFinished)
  const body = await (await request()).text()
  expect(body).toContain("event: error")
  expect(body).not.toContain("event: done")
  expect(stored()).toBeNull()
})
