import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { mockApiSpyResolvedValue } from "../../../lib/api-test-utils.js"
import { api } from "../../../lib/api.js"
import { examDraftStore } from "../../../lib/exam-draft-store.js"
import { makeExamWithCompleteMetadata } from "./fixtures.js"
import {
  getLoader,
  mockApiResolvedValueOnce,
  mockExamsFinalize,
  mockExamsGet,
  mockExamsPatch,
  renderReviewPage,
  setReviewSearch
} from "./setup.js"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2026, 11, 27, 9, 0, 0))
})

afterEach(() => {
  vi.useRealTimers()
})

test("defaults Tahun Pelajaran to the current school year when the exam has none", async () => {
  mockApiResolvedValueOnce(mockExamsGet, { ...makeExamWithCompleteMetadata("E"), academicYear: null })

  await getLoader()({ deps: { examId: "E" } })

  expect(examDraftStore.getSnapshot().metadata.academicYear).toBe("2026/2027")
})

test("saves the prefilled school and school year before finalizing, so every export agrees", async () => {
  const user = userEvent.setup()
  const patchSpy = mockApiSpyResolvedValue(mockExamsPatch, {} as never)
  const finalizeSpy = mockApiSpyResolvedValue(mockExamsFinalize, {} as never)
  mockApiResolvedValueOnce(vi.spyOn(api.me, "get"), { school: "SD Negeri 1 Melati" })
  setReviewSearch({ mode: "fast", examId: "E" })
  mockApiResolvedValueOnce(mockExamsGet, { ...makeExamWithCompleteMetadata("E"), schoolName: null, academicYear: null })
  await getLoader()({ deps: { examId: "E" } })

  renderReviewPage()
  await user.click(screen.getByRole("button", { name: /finalisasi & preview/i }))

  await waitFor(() => {
    expect(finalizeSpy).toHaveBeenCalledWith("E")
  })
  expect(patchSpy).toHaveBeenCalledWith("E", { schoolName: "SD Negeri 1 Melati", academicYear: "2026/2027" })
  expect(patchSpy.mock.invocationCallOrder[0]).toBeLessThan(finalizeSpy.mock.invocationCallOrder[0] ?? 0)
})

test("does not resave metadata the exam already has", async () => {
  const user = userEvent.setup()
  const patchSpy = mockApiSpyResolvedValue(mockExamsPatch, {} as never)
  const finalizeSpy = mockApiSpyResolvedValue(mockExamsFinalize, {} as never)
  setReviewSearch({ mode: "fast", examId: "E" })
  mockApiResolvedValueOnce(mockExamsGet, makeExamWithCompleteMetadata("E"))
  await getLoader()({ deps: { examId: "E" } })

  renderReviewPage()
  await user.click(screen.getByRole("button", { name: /finalisasi & preview/i }))

  await waitFor(() => {
    expect(finalizeSpy).toHaveBeenCalledWith("E")
  })
  expect(patchSpy).not.toHaveBeenCalled()
})
