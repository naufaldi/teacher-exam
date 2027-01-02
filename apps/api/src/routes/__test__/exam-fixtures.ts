import { expect } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import { createTestApp, type TestApp, type TestAppOptions, type TestResponse } from "../../__test__/sqlite-test-app"

export const limit = (max = 10_000) => ({ windows: [{ windowMs: 60_000, max }] })

/** Test app with a working AI fake and rate limits high enough for multi-step scenarios. */
export const examApp = (options: TestAppOptions = {}) =>
  createTestApp({
    aiService: fakeAi(),
    rateLimit: limit(),
    aiRateLimit: limit(),
    publicBankRateLimit: limit(),
    ...options
  })

export const notFound = (error = "Exam not found") => ({ _tag: "ApiNotFound", error, code: "NOT_FOUND" })
export const dbError = (error: string) => ({ _tag: "ApiDatabaseError", error, code: "DATABASE_ERROR" })
export const invalid = (details: string) => ({
  _tag: "ApiValidationError422",
  error: "Validation failed",
  code: "VALIDATION_ERROR",
  details
})

export async function expectError(response: Promise<TestResponse>, status: number, body: object) {
  const res = await response
  expect({ status: res.status, body: res.body }).toEqual({ status, body })
}

export const snapshot = (app: TestApp) => [app.rows("SELECT * FROM exams"), app.rows("SELECT * FROM questions")]
export const maxBinds = (app: TestApp) => Math.max(...app.prepared.map((sql) => sql.split("?").length - 1))
export const abortOn = (app: TestApp, event: string) =>
  app.store.exec(`CREATE TRIGGER fail BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`)

export const banked = { status: "final", isPublic: true, bankedAt: new Date(1000) } as const
export const shared = {
  status: "final",
  isPublic: true,
  publicShareSlug: "slug",
  publishedAt: new Date("2026-05-08T09:00:00.000Z")
} as const

export const options = { a: "Satu", b: "Dua", c: "Tiga", d: "Empat" }
export const statements = [
  { text: "Satu", answer: true },
  { text: "Dua", answer: false },
  { text: "Tiga", answer: true }
]
const blank = { optionA: null, optionB: null, optionC: null, optionD: null, correctAnswer: null }
export const multiRow = { ...blank, type: "mcq_multi", payload: { options, correct: ["a", "c"] } }
export const tfRow = { ...blank, type: "true_false", payload: { statements } }
export const failed = { generationFailed: true }
export const figure = { type: "circle", radius: 7, label: "r = 7 cm" }
export const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#336699"/></svg>`
export const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
export const jpeg = (bytes: number) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(bytes - 3)]).toString("base64")
