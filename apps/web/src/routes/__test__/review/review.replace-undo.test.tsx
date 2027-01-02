import type { McqSingleQuestion } from "@teacher-exam/shared"
import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { makeMcqSingle } from "../../../test/fixtures/exam.js"
import { openReview, saveEditedText } from "./interactions.js"
import {
  mockApiResolvedValueOnce,
  mockQuestionsPatch,
  mockQuestionsRegenerate,
  mockQuestionsRemoveImage,
  mockQuestionsSetImage,
  mockQuestionsUndoRegenerate,
  mockToast
} from "./setup.js"

const original: McqSingleQuestion = { ...makeMcqSingle(1), text: "Soal asli" }
const replacement: McqSingleQuestion = { ...original, text: "Soal pengganti" }
const image = { source: "svg", svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>" } as const

async function replace(user: ReturnType<typeof userEvent.setup>, result: McqSingleQuestion = replacement) {
  mockApiResolvedValueOnce(mockQuestionsRegenerate, result)
  await user.click(screen.getByTestId("replace-question-1"))
  await user.click(await screen.findByTestId("regenerate-confirm"))
  return screen.findByRole("button", { name: "Kembalikan soal sebelumnya" })
}

describe("ReviewPage — Ganti soal", () => {
  it("is offered on every normal question in fast mode", async () => {
    await openReview("fast", [original, { ...makeMcqSingle(2), generationFailed: true }])
    expect(screen.getByTestId("replace-question-1")).toHaveTextContent("Ganti soal")
    expect(screen.queryByTestId("replace-question-2")).not.toBeInTheDocument()
  })

  it("is offered only on accepted questions in detail mode", async () => {
    await openReview("slow", [original, makeMcqSingle(2, "a", { status: "pending" })])
    expect(screen.getByTestId("replace-question-1")).toHaveTextContent("Ganti soal")
    expect(screen.queryByTestId("replace-question-2")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Tolak" })).toBeInTheDocument()
  })

  it("keeps a locally accepted status when a failed replacement is cancelled", async () => {
    const user = userEvent.setup()
    await openReview("slow", [{ ...original, status: "pending" }])
    mockApiResolvedValueOnce(mockQuestionsPatch, original)
    await user.click(screen.getByRole("button", { name: "Terima" }))
    mockQuestionsRegenerate.mockRejectedValueOnce(new Error("gagal"))
    await user.click(screen.getByTestId("replace-question-1"))
    await user.click(await screen.findByTestId("regenerate-confirm"))
    await user.click(await screen.findByRole("button", { name: "Batalkan" }))
    expect(screen.getByText("Diterima")).toBeInTheDocument()
  })
})

describe("ReviewPage — undo replacement", () => {
  it("restores the previous question and status in detail mode", async () => {
    const user = userEvent.setup()
    await openReview("slow", [original])
    const undo = await replace(user, { ...replacement, status: "pending" })
    expect(screen.queryByText("Diterima")).not.toBeInTheDocument()

    mockApiResolvedValueOnce(mockQuestionsUndoRegenerate, original)
    await user.click(undo)

    expect(await screen.findByText("Soal asli")).toBeInTheDocument()
    expect(mockQuestionsUndoRegenerate).toHaveBeenCalledWith("q-1")
    expect(screen.getByText("Diterima")).toBeInTheDocument()
    expect(screen.queryByTestId("undo-replace-1")).not.toBeInTheDocument()
  })

  it("restores the previous question in fast mode", async () => {
    const user = userEvent.setup()
    await openReview("fast", [original])
    const undo = await replace(user)
    mockApiResolvedValueOnce(mockQuestionsUndoRegenerate, original)
    await user.click(undo)
    expect(await screen.findByText("Soal asli")).toBeInTheDocument()
  })

  it("keeps the action and reports an error when undo fails", async () => {
    const user = userEvent.setup()
    await openReview("fast", [original])
    const undo = await replace(user)
    mockQuestionsUndoRegenerate.mockRejectedValueOnce(new Error("gagal"))
    await user.click(undo)
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "error", title: "Gagal mengembalikan soal" })
      )
    )
    expect(screen.getByTestId("undo-replace-1")).toBeEnabled()
  })

  it("is not offered after replacing a failed placeholder", async () => {
    const user = userEvent.setup()
    await openReview("fast", [{ ...original, generationFailed: true }])
    mockApiResolvedValueOnce(mockQuestionsRegenerate, replacement)
    await user.click(screen.getByTestId("fast-regenerate-1"))
    await screen.findByText("Soal pengganti")
    expect(screen.queryByTestId("undo-replace-1")).not.toBeInTheDocument()
  })

  it("disappears after a content edit", async () => {
    const user = userEvent.setup()
    await openReview("fast", [original])
    await replace(user)
    mockApiResolvedValueOnce(mockQuestionsPatch, { ...replacement, text: "Diedit guru" })
    await user.click(screen.getByRole("button", { name: "Edit cepat soal 1" }))
    await saveEditedText(user, "Diedit guru")
    await waitFor(() => expect(screen.queryByTestId("undo-replace-1")).not.toBeInTheDocument())
  })

  it("disappears after an image is added", async () => {
    const user = userEvent.setup()
    await openReview("slow", [original])
    await replace(user, { ...replacement, status: "pending" })
    mockApiResolvedValueOnce(mockQuestionsSetImage, { ...replacement, image })
    await user.click(screen.getByRole("button", { name: "Gambar SVG" }))
    await waitFor(() => expect(screen.queryByTestId("undo-replace-1")).not.toBeInTheDocument())
  })

  it("disappears after an image is removed", async () => {
    const user = userEvent.setup()
    await openReview("slow", [original])
    await replace(user, { ...replacement, status: "pending", image })
    mockApiResolvedValueOnce(mockQuestionsRemoveImage, replacement)
    await user.click(screen.getByRole("button", { name: "Hapus gambar" }))
    await waitFor(() => expect(screen.queryByTestId("undo-replace-1")).not.toBeInTheDocument())
  })
})

describe("ReviewPage — retry keeps the full input", () => {
  const input = { hint: "fokus", direction: "harder", type: "true_false" }

  async function failReplacement(mode: "fast" | "slow") {
    const user = userEvent.setup()
    await openReview(mode, [original])
    mockQuestionsRegenerate.mockRejectedValueOnce(new Error("gagal"))
    await user.click(screen.getByTestId("replace-question-1"))
    await user.click(await screen.findByTestId("regenerate-direction-harder"))
    await user.selectOptions(screen.getByTestId("regenerate-type"), "true_false")
    await user.type(screen.getByTestId("regenerate-hint"), "fokus")
    await user.click(screen.getByTestId("regenerate-confirm"))
    mockApiResolvedValueOnce(mockQuestionsRegenerate, replacement)
    return user
  }

  it.each(["fast", "slow"] as const)("prefills the retry dialog in %s mode", async (mode) => {
    const user = await failReplacement(mode)
    await user.click(await screen.findByRole("button", { name: "Coba lagi" }))
    await user.click(await screen.findByTestId("regenerate-confirm"))
    await waitFor(() => expect(mockQuestionsRegenerate).toHaveBeenCalledTimes(2))
    expect(mockQuestionsRegenerate).toHaveBeenLastCalledWith("q-1", input)
  })

  it("reuses it for batch retry", async () => {
    const user = await failReplacement("slow")
    await user.click(await screen.findByText(/Coba lagi yang gagal/))
    await user.click(await screen.findByRole("button", { name: /Coba lagi semua/ }))
    await waitFor(() => expect(mockQuestionsRegenerate).toHaveBeenCalledTimes(2))
    expect(mockQuestionsRegenerate).toHaveBeenLastCalledWith("q-1", input)
  })
})
