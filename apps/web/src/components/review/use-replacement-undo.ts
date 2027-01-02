import type { Question } from "@teacher-exam/shared"
import { useToast } from "@teacher-exam/ui"
import { type Dispatch, type SetStateAction, useState } from "react"
import { api, unwrapApiEither } from "../../lib/api.js"
import { examDraftStore } from "../../lib/exam-draft-store.js"
import type { QuestionStatus } from "../../lib/review-config.js"
import { fastModeStatus } from "../../lib/review-selectors.js"

/** Tracks which replaced questions can be restored and applies server results to the draft. */
export function useReplacementUndo(
  mode: "fast" | "slow",
  setStatuses: Dispatch<SetStateAction<Record<string, QuestionStatus>>>
) {
  const { toast } = useToast()
  const [undoableIds, setUndoableIds] = useState<ReadonlySet<string>>(new Set())
  const [undoingId, setUndoingId] = useState<string | null>(null)

  const markUndoable = (id: string, undoable: boolean) =>
    setUndoableIds((prev) => {
      const next = new Set(prev)
      if (undoable) next.add(id)
      else next.delete(id)
      return next
    })

  const applyServerQuestion = (server: Question) => {
    examDraftStore.replaceQuestion(server.id, server)
    markUndoable(server.id, false)
    if (mode === "fast") setStatuses((prev) => ({ ...prev, [server.id]: fastModeStatus(server) }))
  }

  const undo = async (id: string): Promise<boolean> => {
    setUndoingId(id)
    try {
      const restored = unwrapApiEither(await api.questions.undoRegenerate(id))
      applyServerQuestion(restored)
      if (mode === "slow") setStatuses((prev) => ({ ...prev, [id]: restored.status }))
      return true
    } catch (err) {
      toast({
        variant: "error",
        title: "Gagal mengembalikan soal",
        description: err instanceof Error ? err.message : "Coba lagi."
      })
      return false
    } finally {
      setUndoingId(null)
    }
  }

  return {
    applyServerQuestion,
    markReplaced: (id: string, original: Question | undefined) =>
      markUndoable(id, original !== undefined && original.generationFailed !== true),
    canUndo: (id: string) => undoableIds.has(id),
    isUndoing: undoingId !== null,
    undo
  }
}
