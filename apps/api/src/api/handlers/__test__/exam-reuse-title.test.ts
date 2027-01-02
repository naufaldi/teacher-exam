import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { buildHttpApiTestApp } from "../../../routes/__test__/http-api-setup"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

let fixture: SqliteD1Fixture
let app: ReturnType<typeof buildHttpApiTestApp>

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  app = buildHttpApiTestApp({ userId: "teacher", dbLayer: fixture.layer })
})

afterEach(async () => {
  await app.dispose()
  fixture.close()
})

function seed(owner = "teacher", title = "Matematika / Kelas 5 / UAS / Pecahan Senilai / 1 Jun 2026") {
  fixture.store.prepare(`
    INSERT INTO exams (id, user_id, title, subject, grade, difficulty, topics, review_mode, status, school_name,
      exam_type, exam_date, class_context, is_public, banked_at)
    VALUES ('src', ?, ?, 'matematika', 5, 'sedang', '["Pecahan Senilai"]', 'slow', 'final', 'SD Asal',
      'sas', '2026-06-01', 'Konteks asal', 1, 1000)
  `).run(owner, title)
  fixture.store.exec(`
    INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, status)
    VALUES ('q1', 'src', 1, 'Soal', '1', '2', '3', '4', 'a', 'accepted')
  `)
}

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  })

async function reuse() {
  const res = await send("POST", "/api/bank/use-sheet", { sourceExamId: "src" })
  expect(res.status).toBe(201)
  const body = (await res.json()) as { examId: string; reviewMode?: string }
  const row = fixture.store.prepare("SELECT title, school_name, exam_date, class_context FROM exams WHERE id = ?")
    .get(body.examId)
  return { body, row }
}

async function patchTitle(body: unknown) {
  const res = await send("PATCH", "/api/exams/src", body)
  expect(res.status).toBe(200)
  return ((await res.json()) as { title: string }).title
}

it("reuses another teacher's sheet without their school, date or class context", async () => {
  seed("other", "Judul Guru Lain")
  const { body, row } = await reuse()
  expect(body.reviewMode).toBe("slow")
  expect(row).toEqual({
    title: "Matematika / Kelas 5 / UAS / Pecahan Senilai",
    school_name: null,
    exam_date: null,
    class_context: null
  })
})

it("keeps the fields of an own sheet on reuse", async () => {
  seed()
  expect((await reuse()).row).toEqual({
    title: "Matematika / Kelas 5 / UAS / Pecahan Senilai / 1 Jun 2026",
    school_name: "SD Asal",
    exam_date: "2026-06-01",
    class_context: "Konteks asal"
  })
})

it.each(["/api/bank/sheets", "/api/bank/sheets/public"])("filters topics partially on %s", async (path) => {
  seed()
  const total = async (topic: string) =>
    ((await (await send("GET", `${path}?topic=${encodeURIComponent(topic)}`)).json()) as { total: number }).total
  expect(await total("pECAH")).toBe(1)
  expect(await total("%")).toBe(0)
  expect(await total("x".repeat(80))).toBe(0)
  expect(fixture.prepared.join(" ")).not.toMatch(/like/i)
})

it("refreshes an automatic title until the teacher renames it", async () => {
  seed("teacher", "Matematika / Kelas 5 / UAS")
  expect(await patchTitle({ examDate: "2026-07-02" })).toBe("Matematika / Kelas 5 / UAS / Pecahan Senilai / 2 Jul 2026")
  expect(await patchTitle({ examType: "sts" })).toBe("Matematika / Kelas 5 / UTS / Pecahan Senilai / 2 Jul 2026")
  expect(await patchTitle({ title: "  Remedial 5A  " })).toBe("Remedial 5A")
  expect(await patchTitle({ examType: "sas" })).toBe("Remedial 5A")
})

it("prefers an explicit title sent with a date change", async () => {
  seed()
  expect(await patchTitle({ title: "Khusus", examDate: "2026-07-02" })).toBe("Khusus")
})

it.each(["", "   ", "x".repeat(121)])("rejects an invalid title %#", async (title) => {
  seed()
  expect((await send("PATCH", "/api/exams/src", { title })).status).toBe(422)
})

it("marks the duplicate of a renamed sheet", async () => {
  seed("teacher", "Remedial 5A")
  const res = await send("POST", "/api/exams/src/duplicate")
  expect(await res.json()).toMatchObject({ title: "Remedial 5A (salinan)" })
})

it("counts every question of a draft and only accepted ones of a final sheet", async () => {
  seed()
  fixture.store.exec(`
    INSERT INTO exams (id, user_id, title, grade, difficulty) VALUES ('d', 'teacher', 'Draf', 5, 'sedang');
    INSERT INTO questions (id, exam_id, number, text, status) VALUES
      ('q2', 'src', 2, 'Soal', 'pending'), ('q3', 'd', 1, 'Soal', 'pending'), ('q4', 'd', 2, 'Soal', 'accepted');
  `)
  const list = (await (await send("GET", "/api/exams")).json()) as Array<{ id: string; questionCount: number }>
  expect(Object.fromEntries(list.map((exam) => [exam.id, exam.questionCount]))).toEqual({ src: 1, d: 2 })
})
