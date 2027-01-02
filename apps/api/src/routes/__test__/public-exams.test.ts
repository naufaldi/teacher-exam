import { expect, it } from "vitest"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { examApp, expectError, limit, shared } from "./exam-fixtures"

const missing = { _tag: "ApiPublicExamNotFound", error: "Public exam not found", code: "NOT_FOUND" }
const read = (app: TestApp, slug = "slug") => app.get(`/public/exams/${slug}`, { as: null })

it("serves accepted questions without the owner or source settings", async () => {
  const app = examApp()
  const pdf = app.seed.pdfUpload()
  const { id } = app.seed.exam({
    ...shared,
    bankedAt: new Date(1),
    sourceMode: "combine",
    pdfUploadId: pdf.id,
    freeTopic: "Rahasia",
    discussionMd: "Bahas",
    discussionStale: true
  })
  app.seed.question({ examId: id, number: 2, status: "pending" })
  app.seed.question({ examId: id })
  const { body, status } = await read(app)
  expect(status).toBe(200)
  expect(body).toMatchObject({ id, publishedAt: "2026-05-08T09:00:00.000Z", discussionMd: "Bahas" })
  expect(body.questions).toMatchObject([{ number: 1, status: "accepted" }])
  for (const key of ["userId", "bankedAt", "discussionStale", "pdfUploadId", "freeTopic", "sourceMode"]) {
    expect(body).not.toHaveProperty(key)
  }
})

it("hides unpublished exams and exams with an active session", async () => {
  const app = examApp()
  app.seed.exam({ ...shared, publicShareSlug: "private", isPublic: false })
  app.seed.exam({ ...shared, publicShareSlug: "unpublished", publishedAt: null })
  for (const slug of ["none", "private", "unpublished"]) await expectError(read(app, slug), 404, missing)

  const { id: examId } = app.seed.exam(shared)
  app.seed.session({ examId, status: "closed" })
  app.seed.session({ examId, closesAt: new Date(Date.now() - 1000) })
  expect((await read(app)).status).toBe(200)
  app.seed.session({ examId, status: "scheduled" })
  await expectError(read(app), 404, missing)
})

it.each(["/public/exams/slug", "/public/exams/slug/export?format=docx"])("rate limits %s per IP", async (path) => {
  const app = examApp({ publicBankRateLimit: limit(1) })
  app.seed.question({ examId: app.seed.exam(shared).id })
  expect((await app.get(path, { as: null })).status).toBe(200)
  expect(await app.get(path, { as: null })).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } })
})
