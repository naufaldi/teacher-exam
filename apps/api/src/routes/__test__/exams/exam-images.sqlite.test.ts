import { Effect, Either } from "effect"
import { expect, it, type TestContext, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { setQuestionImageEffect } from "../../../api/handlers/question-image-effects"
import { CurrentUser } from "../../../api/middleware/auth"
import { TestAiLayer } from "../../../api/services/ai"
import { SoalImageModel } from "../../../api/services/soal-image-model"
import { createFakeModelLayersFromText } from "../../../lib/effect-ai/test-utils"
import { createAiService } from "../../../services/AiService"
import { buildHttpApiTestApp } from "../http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

const jpegBase64 = (bytes: number) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(bytes - 3)]).toString("base64")
const legacyImage = { source: "upload", mediaType: "image/jpeg", dataBase64: jpegBase64(1_000_000) }
const json = { "Content-Type": "application/json" }

function setup({ onTestFinished }: TestContext) {
  const { close, layer, prepared, store } = makeSqliteD1Fixture()
  onTestFinished(close)
  store.exec(`
    INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'draft');
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer)
      VALUES ('q', 'e', 1, 'Luas?', '154', '24', '11', '0', 'a');
  `)
  store.prepare("UPDATE questions SET payload = ?").run(JSON.stringify({ image: legacyImage }))
  const app = buildHttpApiTestApp({ userId: "teacher", dbLayer: layer })
  onTestFinished(() => app.dispose())
  const patch = (query: string) =>
    app.request(`/api/exams/e${query}`, { method: "PATCH", headers: json, body: JSON.stringify({ title: "Baru" }) })
  const upload = (bytes: number) =>
    app.request("/api/questions/q/image/upload", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ mediaType: "image/jpeg", dataBase64: jpegBase64(bytes) })
    })
  return { app, layer, patch, prepared, store, upload }
}

it("still loads a stored image above the upload budget", async (context) => {
  const { app } = setup(context)
  const res = await app.request("/api/exams/e")
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ questions: [{ image: legacyImage }] })
})

it("rejects a new upload above the budget and stores one within it", async (context) => {
  const { upload } = setup(context)
  expect((await upload(204_003)).status).toBe(400)
  expect((await upload(204_000)).status).toBe(200)
})

it("saves metadata without reading or returning questions when asked", async (context) => {
  const { patch, prepared, store } = setup(context)
  const res = await patch("?excludeQuestions=true")
  expect(res.status).toBe(200)
  const body = await res.json()
  expect(body).toMatchObject({ id: "e", title: "Baru" })
  expect(body).not.toHaveProperty("questions")
  expect(prepared.some((query) => query.includes("questions"))).toBe(false)
  expect(store.prepare("SELECT title FROM exams").pluck().get()).toBe("Baru")
})

it("keeps returning questions on a plain metadata save", async (context) => {
  const { patch } = setup(context)
  const res = await patch("")
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ title: "Baru", questions: [{ image: legacyImage }] })
})

it.each([
  ["image/jpeg", jpegBase64(30)],
  ["image/png", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="]
])("stores a generated image as %s from its bytes", async (mediaType, dataBase64) => {
  const { close, layer, store } = makeSqliteD1Fixture()
  try {
    store.exec(`
      INSERT INTO exams (id, user_id, title, grade, difficulty, status) VALUES ('e', 'teacher', 'Ujian', 5, 'sedang', 'draft');
      INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer)
        VALUES ('q', 'e', 1, 'Luas?', '154', '24', '11', '0', 'a');
    `)
    const run = (payload: string) =>
      Effect.runPromise(
        setQuestionImageEffect("q", { route: "model" }).pipe(
          Effect.provideService(CurrentUser, { userId: "teacher" }),
          Effect.provideService(SoalImageModel, { generateImage: () => Effect.succeed({ dataBase64: payload }) }),
          Effect.provide(TestAiLayer(createAiService({ layers: createFakeModelLayersFromText("").layers }))),
          Effect.provide(layer),
          Effect.either
        )
      )
    expect(await run(dataBase64)).toMatchObject({ right: { image: { source: "generated", mediaType, dataBase64 } } })
    expect(Either.isLeft(await run(Buffer.from("this is not an image").toString("base64")))).toBe(true)
  } finally {
    close()
  }
})
