import { act, fireEvent, screen } from "@testing-library/react"
import { expect, test } from "vitest"
import { examDraftStore } from "../../../lib/exam-draft-store.js"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import {
  mockApiResolvedValueOnce,
  mockExamsPatch,
  renderReviewPage,
  seedReviewLoader,
  setReviewSearch
} from "./setup.js"

const auto = makeExamWithQuestions("E", {
  questionCount: 2,
  overrides: { title: "Bahasa Indonesia / Kelas 6 / Ulangan Harian / Teks Narasi", schoolName: "SD 1" }
})

async function renderReview(mode: "fast" | "slow") {
  setReviewSearch({ mode, examId: "E" })
  await seedReviewLoader("E", auto)
  renderReviewPage()
}

test.each(["fast", "slow"] as const)("renames the sheet in %s mode", async (mode) => {
  await renderReview(mode)
  expect(screen.getByText(auto.title)).toBeInTheDocument()
  mockApiResolvedValueOnce(mockExamsPatch, { ...auto, title: "Remedial" })
  fireEvent.click(screen.getByRole("button", { name: "Ganti nama" }))
  fireEvent.change(screen.getByLabelText("Nama lembar"), { target: { value: "Remedial" } })
  fireEvent.click(screen.getByRole("button", { name: "Simpan nama" }))
  expect(await screen.findByText("Remedial")).toBeInTheDocument()
  act(() => examDraftStore.setMetadata({ examDate: "2026-10-12" }))
  expect(screen.getByText("Remedial")).toBeInTheDocument()
})

test("shows the refreshed automatic title after the date changes", async () => {
  await renderReview("fast")
  act(() => examDraftStore.setMetadata({ examDate: "2026-10-12" }))
  expect(screen.getByText(`${auto.title} / 12 Okt 2026`)).toBeInTheDocument()
})
