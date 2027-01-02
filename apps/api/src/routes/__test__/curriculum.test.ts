import type { SubjectCatalogItem } from "@teacher-exam/shared"
import { expect, it } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"
import {
  CurriculumServiceLive,
  TestCurriculumFailingLayer,
  TestCurriculumLayer
} from "../../api/services/curriculum-service"

const topics = (subject: string, grade: number) => `/curriculum/bab-topics?subject=${subject}&grade=${grade}`
const tips = (subject: string, grade: number) => `/curriculum/tips?subject=${subject}&grade=${grade}`

it("reports readiness of every grade in the catalog", async () => {
  const { body, status } = await createTestApp().get("/curriculum/catalog")
  expect(status).toBe(200)
  const availability = (key: string) =>
    (body as Array<SubjectCatalogItem>).find((item) => item.key === key)?.grades.map((grade) => grade.availability)
  expect(availability("bahasa_indonesia")).toEqual(["ready", "ready", "ready", "missing", "ready", "ready"])
  expect(availability("matematika")).toEqual(Array(6).fill("ready"))
  expect(availability("ipas")).toEqual(["disabled", "disabled", "ready", "ready", "ready", "ready"])
})

it("serves chapters and CP tips from the bundled corpus", async () => {
  const app = createTestApp({ curriculumLayer: CurriculumServiceLive })
  const chapters = await app.get(topics("pendidikan_pancasila", 1))
  expect(chapters.status).toBe(200)
  expect(chapters.body).toHaveLength(4)
  expect(chapters.body[0]).toEqual({ bab: 1, title: "Aku dan Teman-Temanku", label: "Bab 1: Aku dan Teman-Temanku" })
  expect(chapters.body[3].label).toBe("Bab 4: Aku dan Lingkunganku")
  expect(await app.get(topics("ipas", 1))).toMatchObject({ status: 200, body: [] })

  const { body, status } = await app.get(tips("matematika", 5))
  expect(status).toBe(200)
  expect(body).toMatchObject({
    subject: "matematika",
    grade: 5,
    phase: "C",
    subjectLabel: "Matematika",
    title: "Capaian Pembelajaran Matematika",
    footer: "CP identik untuk Kelas 5 dan 6 — tidak perlu input manual.",
    source: "corpus"
  })
  expect(body.elements).toHaveLength(4)
  expect(body.elements[0].label).toMatch(/Menyimak/i)
  expect(body.elements[1].label).toMatch(/Membaca/i)
})

it.each([
  [1, "Kelas 1 dan 2"],
  [3, "Kelas 3 dan 4"]
])("falls back to built-in tips for kelas %i when the corpus has no CP", async (grade, grades) => {
  const app = createTestApp({ curriculumLayer: TestCurriculumLayer("# Empty\n\n## Bab 1: Foo") })
  const { body, status } = await app.get(tips("matematika", grade))
  expect(status).toBe(200)
  expect(body).toMatchObject({ source: "fallback", footer: expect.stringContaining(grades) })
  expect(body.elements.length).toBeGreaterThan(0)
})

it("degrades to no chapters and built-in tips when the corpus cannot be read", async () => {
  const app = createTestApp({ curriculumLayer: TestCurriculumFailingLayer() })
  expect(await app.get(topics("matematika", 5))).toMatchObject({ status: 200, body: [] })
  expect(await app.get(tips("matematika", 5))).toMatchObject({
    status: 200,
    body: { elements: expect.arrayContaining([expect.objectContaining({ label: "Bilangan." })]) }
  })
})
