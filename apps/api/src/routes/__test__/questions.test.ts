import { Effect } from "effect"
import { expect, it, vi } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { setQuestionImageEffect } from "../../api/handlers/question-image-effects"
import { CurrentUser } from "../../api/middleware/auth"
import { TestAiLayer } from "../../api/services/ai"
import { SoalImageModel } from "../../api/services/soal-image-model"
import {
  abortOn,
  dbError,
  examApp,
  expectError,
  failed,
  figure,
  invalid,
  jpeg,
  notFound,
  options,
  png,
  snapshot,
  statements,
  svg
} from "./exam-fixtures"

const single = { _tag: "mcq_single", text: "Soal tulisan guru", options, correct: "c" }
const multi = { _tag: "mcq_multi", text: "Pilih dua", options, correct: ["a", "d"] }
const tf = { _tag: "true_false", text: "Benar atau salah", statements }
const upload = { mediaType: "image/png", dataBase64: png }
const rejected = (error: string) => ({ _tag: "ApiValidationError422NoDetails", error, code: "VALIDATION_ERROR" })

function setup(count = 2, exam: object = {}, app: TestApp = examApp({ driver: "d1" })) {
  app.seed.exam({ id: "e", updatedAt: new Date(1000), ...exam })
  for (let n = 1; n <= count; n++) app.seed.question({ id: `q${n}`, examId: "e", number: n, status: "pending" })
  return app
}
const patch = (app: TestApp, body: object, id = "q1") => app.patch(`/questions/${id}`, body)
const add = (app: TestApp, body: object = single) => app.post("/exams/e/questions", body)
const reorder = (app: TestApp, questionIds: Array<string>) =>
  app.call("PUT", "/exams/e/questions/order", { questionIds })
const order = (app: TestApp) =>
  app.rows("SELECT id, number FROM questions WHERE exam_id = 'e' ORDER BY number").map((q, i) =>
    q.number === i + 1 ? q.id : "gap"
  )
const exam = (app: TestApp) => app.row("SELECT updated_at AS updated, discussion_stale AS stale FROM exams")
const payload = (app: TestApp) => JSON.parse(app.row("SELECT payload FROM questions WHERE id = 'q1'").payload)
const setPayload = (app: TestApp, value: object) =>
  app.store.prepare("UPDATE questions SET payload = ? WHERE id = 'q1'").run(JSON.stringify(value))

it("updates status in at most three D1 statements and keeps the figure", async () => {
  const app = setup()
  setPayload(app, { figure })
  app.seed.question({ id: "theirs", examId: app.seed.exam({ userId: "other" }).id })
  await expectError(patch(app, { status: "accepted" }, "theirs"), 404, notFound("Question not found"))
  expect(app.prepared).toHaveLength(1)
  app.prepared.length = 0
  expect((await patch(app, { status: "accepted" })).body).toMatchObject({ id: "q1", status: "accepted", figure })
  expect(app.prepared.length).toBeLessThanOrEqual(3)
  expect(payload(app)).toEqual({ figure })
  expect(exam(app).updated).toBeGreaterThan(1000)
  expect((await patch(app, { status: "pending" })).body.status).toBe("pending")
})

it("edits content and converts between question types", async () => {
  const app = setup()
  for (const input of [multi, tf, single]) {
    expect((await patch(app, input)).body).toMatchObject({ ...input, id: "q1", number: 1 })
    expect((await app.get("/exams/e")).body.questions[0]).toMatchObject(input)
  }
  expect((await patch(app, { correct: "b" })).body).toMatchObject({ options, correct: "b" })
  expect((await patch(app, { status: "bogus" })).status).toBe(422)
  await expectError(patch(app, {}), 422, rejected("No fields to update"))
  app.store.exec("CREATE TRIGGER skip BEFORE UPDATE ON questions BEGIN SELECT RAISE(IGNORE); END")
  await expectError(patch(app, { text: "x" }), 500, dbError("Question disappeared"))
})

it.each([
  [{ ...failed }, "generationFailed"],
  [{ qualityFindings: [{ code: "near_duplicate", message: "Mirip." }] }, "qualityFindings"]
])("clears verdicts only when content changes %#", async (mark, key) => {
  const app = setup()
  setPayload(app, { ...mark, cognitiveLevel: "C2" })
  app.store.exec("UPDATE questions SET validation_status = 'needs_review', validation_reason = 'Mirip.'")
  const kept = (await patch(app, { status: "accepted" })).body
  expect(kept).toMatchObject({ validationStatus: "needs_review", ...mark })
  const edited = (await patch(app, { text: "Soal baru" })).body
  expect(edited).toMatchObject({ validationStatus: null, validationReason: null, cognitiveLevel: "C2" })
  expect(edited).not.toHaveProperty(key)
})

it("adds, reorders and removes questions on a draft", async () => {
  const app = setup(2, { discussionMd: "Bahas" })
  for (const input of [single, multi, tf]) {
    const { body, status } = await add(app, input)
    expect(status).toBe(201)
    expect(body.discussionStale).toBe(true)
    expect(body.questions.at(-1)).toMatchObject({ ...input, examId: "e", status: "accepted" })
  }
  expect(exam(app).updated).toBeGreaterThan(1000)
  const ids = order(app).reverse()
  expect(ids).toHaveLength(5)
  app.store.exec("UPDATE exams SET discussion_stale = 0")
  expect((await reorder(app, ids)).body.discussionStale).toBe(true)
  expect(order(app)).toEqual(ids)
  app.store.exec("UPDATE exams SET discussion_stale = 0")
  const removed = (await app.del("/questions/q1")).body
  expect(removed.discussionStale).toBe(true)
  expect(removed.questions).toMatchObject(ids.slice(0, 4).map((id, i) => ({ id, number: i + 1 })))
  expect(order(app)).toEqual(ids.slice(0, 4))
})

it("enforces sheet limits and a matching order", async () => {
  const app = setup(50)
  expect((await add(app, { ...single, text: "" })).status).toBe(422)
  await expectError(add(app), 422, rejected("Satu lembar maksimal 50 soal."))
  const ids = order(app).reverse()
  expect((await reorder(app, ids)).status).toBe(200)
  expect(order(app)).toEqual(ids)
  expect(exam(app).stale).toBe(0)

  app.store.exec("DELETE FROM questions WHERE id NOT IN ('q1', 'q2'); UPDATE questions SET number = 1 WHERE id = 'q1'")
  app.seed.question({ id: "f", examId: app.seed.exam().id })
  expect((await reorder(app, ["q1"])).status).toBe(409)
  expect((await reorder(app, ["q1", "f"])).status).toBe(409)
  expect((await reorder(app, ["q1", "q1"])).status).toBe(422)

  const results = (await Promise.all([app.del("/questions/q1"), app.del("/questions/q2")])).map((r) => r.status)
  expect(results.filter((s) => s === 200)).toHaveLength(1)
  expect([409, 422]).toContain(results.find((s) => s !== 200))
  const [last] = order(app)
  await expectError(app.del(`/questions/${last}`), 422, rejected("Satu lembar minimal 1 soal."))
})

const compose = (app: TestApp) => [add(app), app.del("/questions/q1"), reorder(app, ["q2", "q1"])]
const statuses = async (app: TestApp) => (await Promise.all(compose(app))).map((r) => r.status)

it("refuses composition on final or generating sheets and rolls back failed writes", async () => {
  const app = setup(2, { status: "final" })
  expect(await statuses(app)).toEqual([409, 409, 409])
  app.store.exec("UPDATE exams SET status = 'draft'")
  app.seed.job({ examId: "e", status: "running" })
  expect(await statuses(app)).toEqual([409, 409, 409])
  app.store.exec("DELETE FROM generation_jobs")
  const before = snapshot(app)
  abortOn(app, "UPDATE ON exams")
  expect(await statuses(app)).toEqual([500, 500, 500])
  expect(snapshot(app)).toEqual(before)
})

it("draws, uploads and removes an image beside the figure", async () => {
  const app = setup(
    1,
    {},
    examApp({ aiService: fakeAi({ generatePlainText: () => Effect.succeed("```svg\n" + svg + "\n```") }) })
  )
  setPayload(app, { figure })
  const drawn = { source: "svg", svg }
  expect((await app.post("/questions/q1/image", { route: "svg" })).body).toMatchObject({ image: drawn, figure })
  expect(payload(app)).toEqual({ figure, image: drawn })
  expect(exam(app).updated).toBeGreaterThan(1000)
  expect((await app.post("/questions/q1/image", { route: "model" })).body.image).toEqual({
    source: "generated",
    mediaType: "image/png",
    dataBase64: png
  })
  expect((await app.post("/questions/q1/image/upload", upload)).body.image).toEqual({ source: "upload", ...upload })
  const removed = (await app.del("/questions/q1/image")).body
  expect(removed.image).toBeUndefined()
  expect(payload(app)).toEqual({ figure })
})

it("rejects unusable images", async () => {
  const generateRaw = vi.fn(() => Effect.succeed(svg))
  const app = setup(1, {}, examApp({ driver: "d1", aiService: fakeAi({ generateRaw }) }))
  await expectError(app.post("/questions/q1/image", { route: "svg" }), 502, {
    _tag: "ApiAiError",
    error: "SVG image failed",
    code: "AI_ERROR"
  })
  expect(generateRaw).not.toHaveBeenCalled()
  const send = (dataBase64: string, mediaType = "image/jpeg") =>
    app.post("/questions/q1/image/upload", { mediaType, dataBase64 })
  await expectError(send("aGVsbG8=", "image/png"), 422, invalid("Image bytes do not match the declared type"))
  expect((await send(jpeg(204_003))).status).toBe(400)
  expect((await send(jpeg(204_000))).status).toBe(200)

  const draw = (dataBase64: string) =>
    app.run(
      setQuestionImageEffect("q1", { route: "model" }).pipe(
        Effect.provideService(CurrentUser, { userId: "teacher" }),
        Effect.provideService(SoalImageModel, { generateImage: () => Effect.succeed({ dataBase64 }) }),
        Effect.provide(TestAiLayer(fakeAi())),
        Effect.either
      )
    )
  expect(await draw(jpeg(30))).toMatchObject({ right: { image: { source: "generated", mediaType: "image/jpeg" } } })
  expect(await draw(Buffer.from("this is not an image").toString("base64"))).toMatchObject({
    left: { error: "Image model returned no image" }
  })
})

it("hides another teacher's questions and leaves them unchanged", async () => {
  const app = setup(2, { userId: "other" })
  setPayload(app, { image: { source: "svg", svg }, previousVersion: { text: "Lama" } })
  const before = snapshot(app)
  const attempts: Array<[string, string, unknown?]> = [
    ["PATCH", "", { text: "x" }],
    ["DELETE", ""],
    ["POST", "/regenerate", {}],
    ["POST", "/undo-regenerate"],
    ["POST", "/image", { route: "model" }],
    ["POST", "/image/upload", upload],
    ["DELETE", "/image"]
  ]
  for (const [method, sub, json] of attempts) {
    await expectError(app.call(method, `/questions/q1${sub}`, json), 404, notFound("Question not found"))
  }
  await expectError(add(app), 404, notFound())
  await expectError(reorder(app, ["q2", "q1"]), 404, notFound())
  expect(snapshot(app)).toEqual(before)
})
