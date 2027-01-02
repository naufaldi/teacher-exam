import { fireEvent, screen, waitFor } from "@testing-library/react"
import { expect } from "vitest"
import { type ApiCall, click } from "../../__test__/render-route.js"

export const NOW = "2026-04-24T05:00:00.000Z"

/** Bank sheet accepted by both the private and the public listing. */
export const makeBankSheet = (overrides: Record<string, unknown> = {}) => ({
  id: "exam-1",
  userId: "user-1",
  authorName: "Bu Siti",
  title: "Lembar Energi",
  subject: "ipas",
  subjectLabel: null,
  grade: 5,
  topics: ["Energi"],
  difficulty: "sedang",
  examType: "formatif",
  status: "final",
  isPublic: true,
  questionCount: 18,
  bankedAt: NOW,
  createdAt: "2026-01-01T05:00:00.000Z",
  ...overrides
})

export const bankPage = (data: Array<unknown> = [makeBankSheet()], total = data.length) => ({
  data,
  total,
  page: 1,
  limit: 8
})

export const makeCatalogItem = (key: string, grades: Array<number> = [5, 6], availability = "ready") => ({
  key,
  label: key,
  family: key,
  optional: false,
  grades: grades.map((grade) => ({ grade, phase: "C", availability }))
})

export const TIPS = {
  subject: "matematika",
  grade: 5,
  phase: "C",
  subjectLabel: "Matematika",
  title: "Capaian Matematika",
  intro: "Intro capaian",
  elements: [{ label: "Bilangan.", description: "Memahami pecahan." }],
  footer: "CP identik untuk Kelas 5 dan 6",
  source: "corpus"
}

/** Query parameters of the latest call to `route`. */
export const lastQuery = (calls: Array<ApiCall>, route: string) =>
  Object.fromEntries(calls.filter((call) => call.route === route).at(-1)?.query ?? [])

/** Opens the overflow menu of a sheet row and picks `item`. */
export async function pickAction(item: string, scope: HTMLElement = document.body) {
  await click("Aksi lain", scope)
  fireEvent.click(await screen.findByRole("menuitem", { name: item }))
}

export const expectLocation = (router: { state: { location: { href: string } } }, href: string) =>
  waitFor(() => expect(router.state.location.href).toBe(href))
