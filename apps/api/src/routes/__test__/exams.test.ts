import { Effect } from "effect"
import { expect, it, vi } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { TestCurriculumFailingLayer } from "../../api/services/curriculum-service"
import {
  abortOn,
  banked,
  dbError,
  examApp,
  expectError,
  failed,
  jpeg,
  limit,
  maxBinds,
  multiRow,
  notFound,
  snapshot,
  tfRow
} from "./exam-fixtures"

const refused = (error: string, details: object = {}) => ({
  _tag: "ApiFinalizeNotAllowed",
  error,
  code: "FINALIZE_NOT_ALLOWED",
  details: { pendingCount: 0, rejectedCount: 0, ...details }
})

it("lists owned exams newest first with question counts in one D1 query", async () => {
  const app = examApp({ driver: "d1" })
  app.seed.exam({ userId: "other" })
  expect((await app.get("/exams", { as: null })).status).toBe(401)
  expect((await app.get("/exams")).body).toEqual([])
  app.store.exec(`
    WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM seq WHERE n < 98)
    INSERT INTO exams (id, user_id, title, grade, difficulty, created_at)
    SELECT 'sheet-' || n, 'teacher', 'Quiz', 5, 'sedang', n FROM seq`)
  const draft = app.seed.exam({ createdAt: new Date(200), discussionMd: "Panjang" })
  const final = app.seed.exam({ createdAt: new Date(100), status: "final" })
  for (const examId of [draft.id, final.id]) {
    app.seed.question({ examId })
    app.seed.question({ examId, number: 2, status: "pending" })
  }
  app.prepared.length = 0
  const { body } = await app.get("/exams")
  expect(body).toHaveLength(100)
  expect(body.slice(0, 3)).toMatchObject([
    { id: draft.id, questionCount: 2 },
    { id: final.id, questionCount: 1 },
    { id: "sheet-98", questionCount: 0 }
  ])
  expect(body[0]).not.toHaveProperty("discussionMd")
  expect(app.prepared).toHaveLength(1)
  expect(maxBinds(app)).toBe(2)
  expect((await app.get(`/exams/${draft.id}`)).body.discussionMd).toBe("Panjang")
})

it("reads an exam with ordered questions of every type", async () => {
  const app = examApp()
  const { id: examId } = app.seed.exam({ examDate: "12 Oktober 2026" })
  app.seed.question({ examId, number: 3, ...tfRow })
  app.seed.question({ examId, number: 1 })
  app.seed.question({ examId, number: 2, ...multiRow })
  const { body } = await app.get(`/exams/${examId}`)
  expect(body).toMatchObject({ id: examId, userId: "teacher", examDate: "2026-10-12" })
  expect(body.questions.map((q: { _tag: string }) => q._tag)).toEqual(["mcq_single", "mcq_multi", "true_false"])
  expect(body).not.toHaveProperty("generationIncomplete")
  expect((await app.get(`/exams/${examId}/generate-stream`)).status).toBe(200)
  await expectError(app.get("/exams/missing"), 404, notFound())
})

it("separates malformed questions only when asked", async () => {
  const app = examApp()
  const { id: examId } = app.seed.exam()
  app.seed.question({ examId, correctAnswer: "a" })
  app.seed.question({ examId, number: 2, correctAnswer: null })
  const legacy = (await app.get(`/exams/${examId}`)).body
  expect(legacy.questions).toMatchObject([{ correct: "a" }, { number: 2, correct: "a" }])
  expect(legacy).not.toHaveProperty("invalidQuestions")
  app.seed.question({ examId, number: 3, type: "essay" })
  const { body } = await app.get(`/exams/${examId}?includeInvalid=true`)
  expect(body.questions).toMatchObject([{ number: 1, correct: "a" }])
  expect(body.invalidQuestions).toMatchObject([
    { number: 2, reason: "Kunci pilihan ganda tunggal tidak valid" },
    { number: 3, reason: "Jenis soal tidak dikenal" }
  ])
})

it("shows another teacher's public bank sheet without its owner, except during an active session", async () => {
  const app = examApp()
  const { id } = app.seed.exam({ ...banked, userId: "other" })
  app.seed.question({ examId: id, payload: failed })
  app.seed.question({ examId: id, number: 2, correctAnswer: null })
  const { body } = await app.get(`/exams/${id}?includeInvalid=true`)
  expect(body).toMatchObject({ id, questions: [{ number: 1 }], invalidQuestions: [{ number: 2 }] })
  expect(body).not.toHaveProperty("userId")
  expect(body).not.toHaveProperty("generationIncomplete")
  for (const hidden of [{ isPublic: false }, { status: "draft" as const }, { bankedAt: null }]) {
    const other = app.seed.exam({ ...banked, userId: "other", ...hidden })
    await expectError(app.get(`/exams/${other.id}`), 404, notFound())
  }
  app.seed.session({ examId: id })
  await expectError(app.get(`/exams/${id}`), 404, notFound())
  expect((await app.get(`/exams/${id}`, { as: "other" })).status).toBe(200)
})

it("updates metadata in three D1 round trips and can skip the questions", async () => {
  const app = examApp({ driver: "d1" })
  const { id } = app.seed.exam({ instructions: "Tetap" })
  const image = { source: "upload", mediaType: "image/jpeg", dataBase64: jpeg(1_000_000) }
  app.seed.question({ examId: id, payload: { image, ...failed } })
  expect((await app.get(`/exams/${id}`)).body.questions[0].image).toEqual(image)
  app.roundTrips.length = 0
  const fields = {
    title: "Baru",
    schoolName: "SD 1",
    academicYear: "2026/2027",
    semester: "ganjil",
    examType: "sas",
    durationMinutes: 90,
    classContext: "Konteks",
    reviewMode: "slow"
  }
  const { body } = await app.patch(`/exams/${id}`, { ...fields, examDate: "12 Oktober 2026" })
  expect(body).toMatchObject({ ...fields, examDate: "2026-10-12", instructions: "Tetap", questions: [{ image }] })
  expect(body).not.toHaveProperty("generationIncomplete")
  expect(app.roundTrips).toHaveLength(3)
  expect(app.row("SELECT exam_date AS d FROM exams").d).toBe("2026-10-12")

  app.prepared.length = 0
  const light = await app.patch(`/exams/${id}?excludeQuestions=true`, { title: "Ringan" })
  expect(light.body).toMatchObject({ id, title: "Ringan" })
  expect(light.body).not.toHaveProperty("questions")
  expect(app.prepared.join(" ")).not.toContain("questions")
  expect((await app.del(`/exams/${id}`)).status).toBe(204)
  expect(app.rows("SELECT id FROM exams")).toEqual([])
})

it("refreshes an automatic title until the teacher renames it", async () => {
  const app = examApp()
  const { id } = app.seed.exam({
    title: "Matematika / Kelas 5 / UAS",
    topics: ["Pecahan Senilai"],
    examType: "sas",
    examDate: "2026-06-01"
  })
  const title = async (patch: object) => (await app.patch(`/exams/${id}`, patch)).body.title
  expect((await app.post(`/exams/${id}/duplicate`)).body.title).toBe(
    "Matematika / Kelas 5 / UAS / Pecahan Senilai / 1 Jun 2026"
  )
  expect(await title({ examDate: "2026-07-02" })).toBe("Matematika / Kelas 5 / UAS / Pecahan Senilai / 2 Jul 2026")
  expect(await title({ examType: "sts" })).toBe("Matematika / Kelas 5 / UTS / Pecahan Senilai / 2 Jul 2026")
  expect(await title({ title: "  Remedial 5A  ", examDate: "2026-07-03" })).toBe("Remedial 5A")
  expect(await title({ examType: "sas" })).toBe("Remedial 5A")
  expect((await app.post(`/exams/${id}/duplicate`)).body.title).toBe("Remedial 5A (salinan)")
  for (const bad of [{ title: "" }, { title: "   " }, { title: "x".repeat(121) }, { status: "nope" }]) {
    expect((await app.patch(`/exams/${id}`, bad)).status).toBe(422)
  }
})

const copies: Array<[string, (app: TestApp) => Promise<{ status: number; id: string }>]> = [
  ["duplicate", async (app) => {
    const { body, status } = await app.post("/exams/src/duplicate")
    return { status, id: body.id }
  }],
  ["reuse", async (app) => {
    const { body, status } = await app.post("/bank/use-sheet", { sourceExamId: "src" })
    return { status, id: body.examId }
  }]
]

it.each(copies)("%s copies 50 questions atomically within D1 limits", async (_, copy) => {
  const app = examApp({ driver: "d1" })
  app.seed.exam({
    ...banked,
    id: "src",
    semester: "ganjil",
    discussionMd: "Pembahasan",
    discussionStale: true,
    publicShareSlug: "slug",
    sourceMode: "combine"
  })
  app.seed.questions("src", 50)
  const { id, status } = await copy(app)
  expect(status).toBe(201)
  expect(app.rows("SELECT id FROM questions WHERE exam_id = ?", id)).toHaveLength(50)
  expect(app.row("SELECT * FROM exams WHERE id = ?", id)).toMatchObject({
    user_id: "teacher",
    status: "draft",
    semester: "ganjil",
    discussion_stale: 1,
    source_mode: "combine",
    is_public: 0,
    public_share_slug: null,
    banked_at: null
  })
  expect(app.roundTrips).toContain("batch")
  expect(maxBinds(app)).toBeLessThanOrEqual(100)

  abortOn(app, "INSERT ON questions WHEN NEW.number = 50")
  expect((await copy(app)).status).toBe(500)
  expect(app.rows("SELECT id FROM exams")).toHaveLength(2)
  expect(app.rows("SELECT id FROM questions")).toHaveLength(100)
})

it("keeps question status on duplicate and reports an unreadable copy", async () => {
  const app = examApp()
  const { id } = app.seed.exam()
  app.seed.question({ examId: id, status: "pending" })
  expect((await app.post(`/exams/${id}/duplicate`)).body.questions).toMatchObject([{ status: "pending" }])
  app.store.exec(
    "CREATE TRIGGER drop_copy AFTER INSERT ON questions BEGIN DELETE FROM exams WHERE id = NEW.exam_id; END"
  )
  await expectError(app.post(`/exams/${id}/duplicate`), 500, dbError("Failed to retrieve duplicated exam"))
})

it("shares with a stable link and unshares", async () => {
  const app = examApp()
  const { id } = app.seed.exam({ status: "final" })
  const { body } = await app.post(`/exams/${id}/share`)
  expect(body).toEqual({
    slug: expect.any(String),
    publicUrlPath: `/share/${body.slug}`,
    publishedAt: expect.any(String)
  })
  expect((await app.post(`/exams/${id}/share`)).body).toEqual(body)
  expect((await app.get(`/public/exams/${body.slug}`, { as: null })).status).toBe(200)
  expect((await app.post(`/exams/${id}/unshare`)).status).toBe(204)
  expect((await app.get(`/public/exams/${body.slug}`, { as: null })).status).toBe(404)
  expect(app.row("SELECT public_share_slug AS s, published_at AS p FROM exams")).toEqual({ s: null, p: null })
})

const flagged = { qualityFindings: [{ code: "near_duplicate", message: "Mirip." }] }

it.each(
  [
    ["slow", [], refused("Exam has no questions to finalize")],
    [
      "fast",
      [{ number: 20, payload: failed }, { number: 3, payload: failed }, {}],
      refused("Soal nomor 3, 20 belum berhasil dibuat. Buat ulang atau tulis soal itu sebelum finalisasi.", {
        failedQuestionNumbers: [3, 20]
      })
    ],
    [
      "slow",
      [{}, { number: 2, status: "pending" }, { number: 3, status: "rejected" }],
      refused("Not all questions are accepted", { pendingCount: 1, rejectedCount: 1 })
    ],
    [
      "fast",
      [{ status: "pending", payload: flagged }, { number: 2, status: "pending" }],
      refused("Terima atau ganti soal yang perlu ditinjau sebelum finalisasi.", { pendingCount: 1 })
    ]
  ] as const
)("refuses to finalize in %s mode %#", async (reviewMode, questions, error) => {
  const app = examApp()
  const { id } = app.seed.exam({ reviewMode })
  for (const q of questions) app.seed.question({ examId: id, ...q })
  const before = snapshot(app)
  await expectError(app.post(`/exams/${id}/finalize`), 422, error)
  expect(snapshot(app)).toEqual(before)
  if (questions.some((q) => "payload" in q && q.payload === failed)) {
    expect((await app.get(`/exams/${id}`)).body).toMatchObject({
      generationIncomplete: true,
      failedQuestionNumbers: [3, 20]
    })
  }
})

it("finalizes into the public bank and fills a blank school from the profile", async () => {
  const app = examApp()
  app.store.exec("UPDATE user SET school = ' SD Profil ' WHERE id = 'teacher'")
  const slow = app.seed.exam({ reviewMode: "slow", schoolName: " " })
  app.seed.question({ examId: slow.id })
  expect((await app.post(`/exams/${slow.id}/finalize`)).body).toMatchObject({
    status: "final",
    schoolName: "SD Profil",
    bankedAt: expect.any(String),
    questions: [{ status: "accepted" }]
  })
  expect(app.row("SELECT is_public AS p FROM exams WHERE id = ?", slow.id).p).toBe(1)

  const fast = app.seed.exam({ reviewMode: "fast", schoolName: "SD Sendiri" })
  app.seed.question({ examId: fast.id, status: "pending" })
  expect((await app.post(`/exams/${fast.id}/finalize`)).body).toMatchObject({
    schoolName: "SD Sendiri",
    questions: [{ status: "accepted" }]
  })
})

it("stores curriculum verdicts in one D1 batch, skipping failed questions", async () => {
  const validateCurriculum = vi.fn(() =>
    Effect.succeed(
      Array.from({ length: 20 }, (_, i) => ({ number: i + 1, status: "invalid" as const, reason: "Luar" }))
    )
  )
  const app = examApp({ driver: "d1", aiService: fakeAi({ validateCurriculum }), aiRateLimit: limit(2) })
  const { id } = app.seed.exam({ updatedAt: new Date(1) })
  app.seed.question({ examId: id, number: 21, payload: failed })
  expect((await app.post(`/exams/${id}/validate-curriculum`)).body.generationIncomplete).toBe(true)
  expect(validateCurriculum).not.toHaveBeenCalled()

  app.seed.questions(id, 20)
  app.roundTrips.length = 0
  const { body } = await app.post(`/exams/${id}/validate-curriculum`)
  expect(body.questions[0]).toMatchObject({ validationStatus: "invalid", validationReason: "Luar" })
  expect(app.rows("SELECT id FROM questions WHERE validation_status = 'invalid'")).toHaveLength(20)
  expect(app.row("SELECT updated_at AS u FROM exams").u).toBeGreaterThan(1)
  expect(app.roundTrips.filter((trip) => trip === "batch")).toHaveLength(1)
  expect(app.roundTrips.filter((trip) => /^update/i.test(trip))).toEqual([])
  expect((await app.post(`/exams/${id}/validate-curriculum`)).status).toBe(429)
})

it("reports a failed curriculum lookup", async () => {
  const app = examApp({ curriculumLayer: TestCurriculumFailingLayer() })
  const { id } = app.seed.exam()
  app.seed.question({ examId: id })
  await expectError(app.post(`/exams/${id}/validate-curriculum`), 500, dbError("Curriculum lookup failed"))
})

it("hides another teacher's exam and leaves it unchanged", async () => {
  const app = examApp()
  const { id } = app.seed.exam({ userId: "other", status: "final", publicShareSlug: "s" })
  app.seed.question({ examId: id })
  const before = snapshot(app)
  const attempts: Array<[string, string, unknown?]> = [
    ["GET", ""],
    ["PATCH", "", { title: "X" }],
    ["DELETE", ""],
    ["POST", "/duplicate"],
    ["POST", "/share"],
    ["POST", "/unshare"],
    ["POST", "/validate-curriculum"],
    ["POST", "/finalize"],
    ["POST", "/discussion"],
    ["PUT", "/discussion", { discussionMd: "x" }],
    ["GET", "/generate-stream"]
  ]
  for (const [method, sub, json] of attempts) {
    await expectError(app.call(method, `/exams/${id}${sub}`, json), 404, notFound())
  }
  expect(snapshot(app)).toEqual(before)
})
