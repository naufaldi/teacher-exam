import { expect, it } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"

const tpl = { name: "5A", schoolName: "SDN 1", academicYear: "2025/2026", defaultExamType: "formatif" }
const full = {
  ...tpl,
  grade: 5,
  subject: "matematika",
  semester: "ganjil",
  defaultExamDate: "2026-05-14",
  defaultDurationMinutes: 60,
  defaultInstructions: "Teliti."
}
const missing = (error: string) => ({ status: 404, body: { _tag: "ApiNotFound", error, code: "NOT_FOUND" } })

it("creates, lists, updates and deletes a class", async () => {
  const app = createTestApp()
  app.seed.class({ userId: "other" })
  expect((await app.get("/classes", { as: null })).status).toBe(401)
  expect(await app.get("/classes?withStudents=true")).toMatchObject({ status: 200, body: [] })

  const a = await app.post("/classes", { ...tpl, name: " 5A " })
  expect(a.status).toBe(201)
  expect(a.body).toMatchObject({ ...tpl, userId: "teacher", semester: null, defaultInstructions: null })
  expect(a.body).not.toHaveProperty("grade")
  app.store.exec("UPDATE classes SET created_at = 1")

  const { body: b } = await app.post("/classes", full)
  expect(b).toMatchObject(full)
  expect((await app.get("/classes")).body.map((c: { id: string }) => c.id)).toEqual([b.id, a.body.id])

  const updated = await app.patch(`/classes/${b.id}`, { ...tpl, name: "5B", defaultDurationMinutes: 90 })
  expect(updated.body).toMatchObject({ ...full, name: "5B", defaultDurationMinutes: 90 })
  expect((await app.del(`/classes/${b.id}`)).status).toBe(204)
  expect(await app.del(`/classes/${b.id}`)).toMatchObject(missing(`Class ${b.id} not found`))
})

it("rejects invalid class input on create and update", async () => {
  const app = createTestApp()
  const { id } = app.seed.class()
  const invalid = [
    { name: undefined },
    { schoolName: undefined },
    { schoolName: "  " },
    { academicYear: " " },
    { academicYear: "2025/2027" },
    { academicYear: "2025-2026" },
    { academicYear: "25/26" },
    { defaultExamType: undefined },
    { grade: 99 },
    { subject: "nope" },
    { semester: "nope" }
  ]
  for (const bad of invalid) {
    expect((await app.post("/classes", { ...tpl, ...bad })).status, JSON.stringify(bad)).toBe(400)
    expect((await app.patch(`/classes/${id}`, { ...tpl, ...bad })).status, JSON.stringify(bad)).toBe(400)
  }
})

it("manages the roster and marks the class changed", async () => {
  const app = createTestApp()
  const { id } = app.seed.class({ updatedAt: new Date(1) })
  const path = `/classes/${id}/students`
  const add = await app.post(path, { students: [{ name: "Budi", identifier: "01" }, { name: "Ani" }] })
  expect(add.status).toBe(201)
  expect(add.body).toMatchObject([
    { name: "Budi", identifier: "01", classId: id },
    { name: "Ani", identifier: null }
  ])
  expect(app.row("SELECT updated_at AS u FROM classes").u).toBeGreaterThan(1)

  const { body: list } = await app.get(path)
  expect(list.map((s: { name: string }) => s.name)).toEqual(["Ani", "Budi"])
  expect((await app.get("/classes?withStudents=true")).body[0].students).toEqual(list)
  for (const students of [[], [{ name: "" }]]) {
    expect((await app.post(path, { students })).status).toBe(400)
  }

  const elsewhere = app.seed.student({ classId: app.seed.class().id })
  expect(await app.del(`${path}/${elsewhere.id}`)).toMatchObject(missing(`Student ${elsewhere.id} not found`))
  expect((await app.del(`${path}/${list[0].id}`)).status).toBe(204)
  expect(await app.del(`${path}/${list[0].id}`)).toMatchObject(missing(`Student ${list[0].id} not found`))
})

it("hides another teacher's class and leaves it unchanged", async () => {
  const app = createTestApp()
  const { id } = app.seed.class({ userId: "other" })
  const student = app.seed.student({ classId: id })
  const snapshot = () => [app.rows("SELECT * FROM classes"), app.rows("SELECT * FROM students")]
  const before = snapshot()
  const attempts: Array<[string, string, unknown?]> = [
    ["PATCH", "", tpl],
    ["DELETE", ""],
    ["GET", "/students"],
    ["POST", "/students", { students: [{ name: "X" }] }],
    ["DELETE", `/students/${student.id}`]
  ]
  for (const [method, sub, json] of attempts) {
    expect(await app.call(method, `/classes/${id}${sub}`, json)).toMatchObject(missing(`Class ${id} not found`))
  }
  expect(snapshot()).toEqual(before)
})

it("reports a failed class insert", async () => {
  const app = createTestApp()
  app.store.exec("CREATE TRIGGER skip BEFORE INSERT ON classes BEGIN SELECT RAISE(IGNORE); END")
  expect(await app.post("/classes", tpl)).toMatchObject({
    status: 500,
    body: { _tag: "ApiDatabaseError", error: "Class save failed: No row returned", code: "DATABASE_ERROR" }
  })
})

it("adds a 40-student roster within D1's 100-bind limit", async () => {
  const app = createTestApp({ driver: "d1" })
  const { id } = app.seed.class()
  const students = Array.from({ length: 40 }, (_, i) => ({ name: `Siswa ${i}` }))
  expect((await app.post(`/classes/${id}/students`, { students })).status).toBe(201)
  expect(Math.max(...app.prepared.map((sql) => sql.split("?").length - 1))).toBeLessThanOrEqual(100)
  expect(app.rows("SELECT id FROM students")).toHaveLength(40)
})
