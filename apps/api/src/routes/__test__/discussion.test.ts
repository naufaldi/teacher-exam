import { Stream } from "effect"
import { expect, it } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { AiGenerationError } from "../../errors"
import { examApp, expectError } from "./exam-fixtures"

const failure = Stream.fail(new AiGenerationError({ cause: "putus" }))

function setup(exam: object = {}) {
  const state = { stream: Stream.make("Jawaban ", "A") as Stream.Stream<string, AiGenerationError> }
  const app = examApp({ driver: "d1", aiService: fakeAi({ streamDiscussion: () => state.stream }) })
  app.seed.exam({ id: "e", status: "final", ...exam })
  app.seed.question({ id: "q", examId: "e" })
  return { app, state }
}
const read = async (app: TestApp) => (await app.get("/exams/e")).body
const generate = (app: TestApp, query = "") => app.post(`/exams/e/discussion${query}`)
const save = (app: TestApp, discussionMd: string) => app.call("PUT", "/exams/e/discussion", { discussionMd })

it("streams pembahasan as server-sent events and stores it before done", async () => {
  const { app, state } = setup()
  state.stream = Stream.concat(Stream.succeed("Jawa"), failure)
  const broken = (await generate(app)).body
  expect(broken).toContain(`event: error\ndata: {"message":"putus"}`)
  expect(broken).not.toContain("event: done")
  expect((await read(app)).discussionMd).toBeNull()

  state.stream = Stream.make("Jawaban ", "A")
  const { body, headers } = await generate(app)
  expect(headers.get("content-type")).toContain("text/event-stream")
  const events = body.trim().split("\n\n")
  expect(events.slice(0, 2)).toEqual([
    `event: chunk\ndata: {"text":"Jawaban "}`,
    `event: chunk\ndata: {"text":"A"}`
  ])
  expect(events[2]).toMatch(/^event: done\n/)
  expect(JSON.parse(events[2].split("data: ")[1])).toMatchObject({ discussionMd: "Jawaban A" })
  expect((await read(app)).discussionMd).toBe("Jawaban A")
})

it("requires a final exam and replaces existing pembahasan only on request", async () => {
  const { app, state } = setup({ discussionMd: "Lama", discussionStale: true })
  app.seed.exam({ id: "d" })
  await expectError(app.post("/exams/d/discussion"), 400, {
    _tag: "ApiExamNotFinal",
    error: "Exam must be finalized before generating discussion",
    code: "EXAM_NOT_FINAL"
  })
  await expectError(generate(app), 409, {
    _tag: "ApiDiscussionExists",
    error: "Discussion already exists for this exam",
    code: "DISCUSSION_ALREADY_EXISTS"
  })
  state.stream = failure
  expect((await generate(app, "?replace=true")).body).toContain("event: error")
  expect(await read(app)).toMatchObject({ discussionMd: "Lama", discussionStale: true })

  state.stream = Stream.succeed("x".repeat(60_000))
  expect((await generate(app, "?replace=true")).body).toContain("event: done")
  const updated = await read(app)
  expect(updated.discussionMd).toHaveLength(60_000)
  expect(updated.discussionStale).toBeUndefined()
})

it("marks pembahasan stale on content changes until the teacher edits it", async () => {
  const { app } = setup({ discussionMd: "Lama" })
  const changes: Array<[string, string, unknown?]> = [
    ["PATCH", "/questions/q", { _tag: "mcq_single", correct: "c" }],
    ["POST", "/questions/q/regenerate", {}],
    ["POST", "/questions/q/undo-regenerate"]
  ]
  await app.patch("/questions/q", { status: "pending" })
  expect((await read(app)).discussionStale).toBeUndefined()
  for (const [method, path, json] of changes) {
    expect((await app.call(method, path, json)).status).toBe(200)
    expect(await read(app)).toMatchObject({ discussionMd: "Lama", discussionStale: true })
    expect((await save(app, "  Lama  ")).body.discussionMd).toBe("Lama")
    expect((await read(app)).discussionStale).toBeUndefined()
  }
  expect((await save(app, "   ")).status).toBe(422)

  app.store.exec("UPDATE exams SET discussion_md = NULL")
  await app.patch("/questions/q", { text: "Baru?" })
  expect((await read(app)).discussionStale).toBeUndefined()
})
