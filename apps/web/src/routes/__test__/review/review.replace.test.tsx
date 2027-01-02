import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, deferred, sequence } from "../../../__test__/render-route.js"
import { examDraftStore } from "../../../lib/exam-draft-store.js"
import {
  absent,
  btn,
  confirmReplace,
  dialog,
  failed,
  FIGURE,
  finalizeButton,
  findButton,
  findDialog,
  flagged,
  gone,
  IMAGE,
  MODES,
  openEditor,
  openReview,
  pending,
  press,
  pressId,
  q,
  REASON,
  regenQ,
  saveText,
  seen,
  sheet,
  type,
  undoQ
} from "./harness.js"

const fresh = pending(1, { text: "Soal pengganti" })
const input = { hint: "fokus", direction: "harder", type: "true_false" }
const byId = (id: string) => screen.getByTestId(id)

async function failGuidedReplace(trigger: string | Element) {
  press(trigger)
  type(await screen.findByTestId("regenerate-hint"), "  fokus  ")
  pressId("regenerate-direction-harder")
  expect(byId("regenerate-direction-harder")).toHaveAttribute("aria-pressed", "true")
  type(byId("regenerate-type"), "true_false")
  pressId("regenerate-confirm")
  await seen("Gagal mengganti soal")
}

describe("Replacing a question", () => {
  it("cancels or confirms replacing a rejected question", async () => {
    const reply = deferred()
    const { sent } = await openReview("slow", [pending()], { [regenQ()]: reply.handler })
    press("Tolak")
    expect(await dialog()).toHaveTextContent("Ganti soal #1?")
    expect(byId("regenerate-dialog")).toHaveClass("overflow-y-auto")
    expect(byId("regenerate-confirm")).toHaveFocus()
    expect(byId("regenerate-hint")).toHaveAttribute("maxlength", "1000")
    expect(byId("regenerate-type")).toHaveValue("mcq_single")
    absent("regenerate-image-warning")
    press("Batal", await dialog())
    await waitFor(() => expect(findDialog()).toBeNull())
    expect(sent(regenQ())).toEqual([])

    press("Tolak")
    type(await screen.findByTestId("regenerate-hint"), "   ")
    pressId("regenerate-direction-easier")
    pressId("regenerate-direction-easier")
    pressId("regenerate-confirm")
    await seen("AI sedang mengganti soal...")
    expect(sent(regenQ())).toEqual([{}])
    reply.resolve(fresh)
    await seen("Soal baru")
  })

  it("restores the earlier status when a replacement is undone in detail mode", async () => {
    await openReview("slow", [q()], { [regenQ()]: fresh, [undoQ()]: sequence(apiError(500), q()) })
    await confirmReplace()
    await seen("Soal pengganti")
    expect(screen.queryByText("Diterima")).toBeNull()
    const editor = await openEditor("slow")
    expect(screen.getByLabelText("Teks soal")).toHaveValue("Soal pengganti")
    press("Batal", editor)
    pressId("undo-replace-1")
    await seen("Gagal mengembalikan soal")
    pressId("undo-replace-1")
    await seen("Diterima")
    absent("undo-replace-1")
    expect(screen.queryByText("Soal baru")).toBeNull()
  })

  it("holds a flagged replacement in fast mode and restores on undo", async () => {
    await openReview("fast", [q()], { [regenQ()]: flagged(), [undoQ()]: q() })
    await confirmReplace()
    await screen.findByTestId("quality-pending-1")
    pressId("undo-replace-1")
    await waitFor(() => absent("quality-pending-1"))
    expect(screen.getAllByText("1 soal auto-diterima")).toHaveLength(2)
  })

  it.each(
    [
      ["fast", "an edit"],
      ["slow", "adding an image"],
      ["slow", "removing an image"]
    ] as const
  )("drops undo in %s mode after %s", async (mode, change) => {
    const replaced = change === "removing an image" ? { ...fresh, image: IMAGE } : fresh
    await openReview(mode, [q()], {
      [regenQ()]: replaced,
      "POST /api/questions/q-1/image": { ...fresh, image: IMAGE },
      "DELETE /api/questions/q-1/image": fresh
    })
    await confirmReplace()
    await screen.findByTestId("undo-replace-1")
    if (change === "an edit") await saveText("Diedit guru", await openEditor(mode))
    else press(change === "adding an image" ? "Gambar SVG" : "Hapus gambar")
    await waitFor(() => absent("undo-replace-1"))
    if (mode === "slow") {
      expect(screen.getByText("Soal baru")).toBeInTheDocument()
      press("Terima")
      expect(screen.queryByText("Soal baru")).toBeNull()
    }
  })

  it.each(MODES)("retries a failed replacement with the same input in %s mode", async (mode) => {
    const { sent } = await openReview(mode, [q()], { [regenQ()]: sequence(apiError(500, "AI gagal"), fresh) })
    await failGuidedReplace(byId("replace-question-1"))
    expect(screen.getByText("AI gagal")).toBeInTheDocument()
    await confirmReplace("Coba lagi")
    await seen("Soal pengganti")
    expect(sent(regenQ())).toEqual([input, input])
  })

  it("cancels a failed replacement keeping the local status, then retries in a batch", async () => {
    const { sent } = await openReview("slow", [pending()], {
      [regenQ()]: sequence(apiError(500), apiError(500), apiError(500), fresh)
    })
    expect(screen.queryByText(/Coba lagi yang gagal/)).toBeNull()
    press("Terima")
    await confirmReplace()
    await seen("Regenerate gagal")
    press("Batalkan")
    expect(screen.queryByText("Regenerate gagal")).toBeNull()
    expect(screen.getByText("Soal nomor 1")).toBeInTheDocument()
    expect(screen.getByText("Diterima")).toBeInTheDocument()

    await failGuidedReplace(byId("replace-question-1"))
    press("Coba lagi yang gagal (1)")
    press("Coba lagi semua", await dialog())
    await seen("Berhasil 0 · Gagal 1")
    press("Coba lagi yang gagal (1)")
    press("Coba lagi semua", await dialog())
    await seen("1 soal berhasil diganti")
    expect(sent(regenQ())).toEqual([{}, input, input, input])
    await gone(/Coba lagi yang gagal/)
  })
})

describe("One-tap fix", () => {
  it.each(MODES)("replaces with the reason and remembers it after a failure in %s mode", async (mode) => {
    const question = flagged(1, {
      qualityFindings: [
        { code: "duplicate_options", message: REASON },
        { code: "near_duplicate", message: "Mirip soal 2." }
      ]
    })
    const { sent } = await openReview(mode, [question], { [regenQ()]: sequence(apiError(500), fresh) })
    const hint = `${REASON} Mirip soal 2.`
    expect(byId("review-reason-1")).toHaveTextContent(hint)
    pressId("fix-question-1")
    await seen("Gagal mengganti soal")
    await confirmReplace("Coba lagi")
    await seen("Soal pengganti")
    absent("review-reason-1")
    expect(sent(regenQ())).toEqual([{ hint }, { hint }])
  })

  it.each([{ figure: FIGURE }, { image: IMAGE }])("asks first when a visual would be lost: %j", async (visual) => {
    const long = "x".repeat(1200)
    const { sent } = await openReview("fast", [flagged(1, { ...visual, validationReason: long, qualityFindings: [] })])
    pressId("fix-question-1")
    expect(await screen.findByTestId("regenerate-hint")).toHaveValue(long.slice(0, 1000))
    expect(byId("regenerate-image-warning")).toHaveTextContent(/dihapus.*Kembalikan soal sebelumnya/)
    expect(sent(regenQ())).toEqual([])
  })
})

describe("Failed generation", () => {
  const broken = sheet([failed(1, { intendedType: "true_false" }), q(2)], {
    generationIncomplete: true,
    failedQuestionNumbers: [1]
  })

  it("warns on arrival, blocks finalizing and recovers the placeholder", async () => {
    const reply = deferred()
    await openReview("fast", broken, { [regenQ()]: reply.handler }, "&from=generate")
    await seen("1 soal perlu dibuat ulang")
    expect(byId("review-only-filter")).toBeChecked()
    expect(byId("generation-incomplete-banner")).toHaveTextContent("1 soal gagal dibuat otomatis")
    absent("curriculum-badge-needs_review")
    absent("replace-question-1")
    absent("review-reason-1")
    expect(finalizeButton()).toBeDisabled()

    pressId("fast-regenerate-1")
    expect(byId("fast-regenerate-1")).toHaveTextContent("Meregenerate…")
    expect(byId("fast-regenerate-1")).toHaveAttribute("aria-busy", "true")
    expect(byId("fast-regenerate-1")).toBeDisabled()
    reply.resolve(fresh)
    await waitFor(() => absent("generation-incomplete-banner"))
    expect(examDraftStore.getSnapshot().generationIncomplete).toBe(false)
    pressId("review-only-filter")
    expect(screen.getByText("Soal pengganti")).toBeInTheDocument()
    absent("undo-replace-1")
    expect(finalizeButton()).toBeEnabled()
  })

  it.each(MODES)("retries a placeholder with its intended type in %s mode", async (mode) => {
    const { sent } = await openReview(mode, broken, { [regenQ()]: sequence(apiError(500), fresh) })
    pressId(`${mode}-regenerate-1`)
    await seen("Gagal mengganti soal")
    expect(findButton("Batalkan")).toBeNull()
    press("Coba lagi")
    expect(await screen.findByTestId("regenerate-type")).toHaveValue("true_false")
    absent("regenerate-direction-easier")
    pressId("regenerate-confirm")
    await seen("Soal pengganti")
    expect(sent(regenQ())).toEqual([{}, {}])
    expect(btn("Tambah soal")).toBeEnabled()
  })
})
