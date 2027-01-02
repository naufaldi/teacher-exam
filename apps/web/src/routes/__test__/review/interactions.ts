import type { Question } from "@teacher-exam/shared"
import { screen } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { makeExamWithCompleteMetadata } from "./fixtures.js"
import { getReviewSearch, mockNavigate, renderReviewPage, seedReviewLoader, setReviewSearch } from "./setup.js"

export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export function lastReviewSearchResult() {
  const calls = mockNavigate.mock.calls as unknown as Array<
    [{ to?: string; search?: unknown }]
  >
  const reviewCall = [...calls].reverse().find(
    (c) => c[0]?.to === "/review" && typeof c[0]?.search === "function"
  )
  if (!reviewCall) throw new Error("expected a navigate({ to: \"/review\", search: fn }) call")
  const fn = reviewCall[0].search as (
    prev: ReturnType<typeof getReviewSearch>
  ) => Record<string, unknown>
  return fn(getReviewSearch())
}

/** Loads an exam with the given questions and renders Review in `mode`. */
export async function openReview(mode: "fast" | "slow", questions: Array<Question>) {
  setReviewSearch({ mode, examId: "E" })
  await seedReviewLoader("E", { ...makeExamWithCompleteMetadata("E"), reviewMode: mode, questions })
  return renderReviewPage()
}

/** Edits the text in the open edit dialog and saves. */
export async function saveEditedText(user: UserEvent, text: string) {
  const textArea = await screen.findByLabelText(/teks soal/i)
  await user.clear(textArea)
  await user.type(textArea, text)
  await user.click(screen.getByRole("button", { name: /simpan perubahan/i }))
}
