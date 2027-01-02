import type { ExamWithQuestions, Question, RegenerateQuestionInput } from "@teacher-exam/shared"
import { useToast } from "@teacher-exam/ui"
import { useEffect, useRef, useState } from "react"
import type { ApiResult } from "../../hooks/use-api-data.js"
import { useQuestionCompose } from "../../hooks/use-question-compose.js"
import { api, unwrapApiEither } from "../../lib/api.js"
import { examDraftStore, useExamDraft } from "../../lib/exam-draft-store.js"
import { hasQuestionVisual, type QuestionStatus } from "../../lib/review-config.js"
import { fastModeStatus, isQualityPending, seedStatus } from "../../lib/review-selectors.js"
import { fileToSoalUpload } from "../../lib/soal-image-file.js"
import { questionDiff } from "./question-edit-dialog.state.js"
import { useReviewAction, useReviewRequest, withId } from "./use-review-action.js"

type Statuses = Record<string, QuestionStatus>

/** Ids marked for eight seconds, used for the "Soal baru" badge. */
function useTimedIds() {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  useEffect(() => {
    const active = timers.current
    return () => Object.values(active).forEach((timer) => clearTimeout(timer))
  }, [])

  const clear = (id: string) => {
    clearTimeout(timers.current[id])
    delete timers.current[id]
    setIds((prev) => (prev.has(id) ? withId(prev, id, false) : prev))
  }
  const mark = (id: string) => {
    clearTimeout(timers.current[id])
    setIds((prev) => withId(prev, id))
    timers.current[id] = setTimeout(() => clear(id), 8000)
  }
  return { has: (id: string) => ids.has(id), mark, clear }
}

/** Decisions, edits, images and replacements for the questions under review. */
export function useReviewQuestions({ exam, filtered, locked, mode, setFiltered }: {
  exam: ExamWithQuestions
  mode: "fast" | "slow"
  locked: boolean
  filtered: boolean
  setFiltered: (filtered: boolean) => void
}) {
  const { questions } = useExamDraft()
  const { toast } = useToast()
  const request = useReviewRequest()
  const image = useReviewAction()
  const undoing = useReviewAction()
  const [statuses, setStatuses] = useState<Statuses>(() =>
    Object.fromEntries(questions.map((q) => [q.id, seedStatus(q, mode)]))
  )
  const [editedIds, setEditedIds] = useState<ReadonlySet<string>>(new Set())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [regeneratingIds, setRegeneratingIds] = useState<ReadonlySet<string>>(new Set())
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set())
  const [undoableIds, setUndoableIds] = useState<ReadonlySet<string>>(new Set())
  const [batching, setBatching] = useState(false)
  const [replacing, setReplacing] = useState<{ id: string; input: RegenerateQuestionInput } | null>(null)
  const lastInputs = useRef<Record<string, RegenerateQuestionInput>>({})
  const snapshots = useRef<Record<string, Question>>({})
  const fresh = useTimedIds()

  useEffect(() => {
    setStatuses((prev) => Object.fromEntries(questions.map((q) => [q.id, prev[q.id] ?? seedStatus(q, mode)])))
  }, [questions, mode])

  const find = (id: string | null | undefined) => questions.find((q) => q.id === id) ?? null
  const statusOf = (id: string) => statuses[id] ?? "pending"
  const putStatus = (id: string, status: QuestionStatus) => setStatuses((prev) => ({ ...prev, [id]: status }))
  const isRegenerating = regeneratingIds.size > 0 || batching || undoing.busy

  const compose = useQuestionCompose({
    exam,
    mode,
    locked: locked || isRegenerating || image.busy,
    filtered,
    setStatuses,
    setFailedRegen: setFailedIds,
    snapshots,
    onWritten: () => setFiltered(false)
  })

  const applyServer = (server: Question) => {
    examDraftStore.replaceQuestion(server.id, server)
    setUndoableIds((prev) => withId(prev, server.id, false))
    if (mode === "fast") putStatus(server.id, fastModeStatus(server))
  }

  const forget = (id: string) => {
    delete snapshots.current[id]
    delete lastInputs.current[id]
    setFailedIds((prev) => withId(prev, id, false))
  }

  const cancelFailed = (id: string) => {
    const snapshot = snapshots.current[id]
    if (snapshot) {
      examDraftStore.replaceQuestion(id, snapshot)
      putStatus(id, snapshot.status)
    }
    forget(id)
  }

  const setStatus = (id: string, status: QuestionStatus) => {
    const prev = statusOf(id)
    if (prev === status) return
    fresh.clear(id)
    putStatus(id, status)
    void request(api.questions.patch(id, { status }), {
      failure: status === "accepted" ? "Gagal menerima soal" : "Gagal menolak soal",
      onFail: () => putStatus(id, prev)
    })
  }

  const acceptAll = async () => {
    const ids = questions
      .filter((q) => (mode === "fast" ? isQualityPending(q, statuses[q.id]) : statusOf(q.id) !== "accepted"))
      .map((q) => q.id)
    if (ids.length === 0) return
    setStatuses((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, "accepted" as const])) }))
    const results = await Promise.allSettled(
      ids.map((id) => api.questions.patch(id, { status: "accepted" }).then((r) => unwrapApiEither(r)))
    )
    const failed = ids.filter((_, i) => results[i]?.status === "rejected")
    if (failed.length === 0) return
    setStatuses((prev) => ({ ...prev, ...Object.fromEntries(failed.map((id) => [id, statusOf(id)])) }))
    toast({
      variant: "error",
      title: `Gagal menerima ${failed.length} soal`,
      description: "Sebagian soal perlu dicoba ulang."
    })
  }

  const saveEdit = (updated: Question) => {
    const original = find(updated.id)
    if (!original) return
    setEditingId(null)
    const diff = questionDiff(original, updated)
    if (diff === null) return
    examDraftStore.replaceQuestion(updated.id, updated)
    setEditedIds((prev) => withId(prev, updated.id))
    void request(api.questions.patch(updated.id, diff), {
      success: "Soal disimpan",
      failure: "Gagal menyimpan perubahan",
      onDone: applyServer,
      onFail: () => examDraftStore.replaceQuestion(updated.id, original)
    })
  }

  const imageControls = (q: Question) => {
    const change = (pending: ApiResult<Question>, failure: string, success = "Gambar tersimpan") =>
      void image.run(pending, { success, failure, onDone: applyServer }, q.id)
    return {
      busy: image.busyKey === q.id,
      hasImage: q.image != null,
      onDrawSvg: () => change(api.questions.setImage(q.id, { route: "svg" }), "Gambar gagal dibuat"),
      onDrawModel: () => change(api.questions.setImage(q.id, { route: "model" }), "Gambar gagal dibuat"),
      onRemove: () => change(api.questions.removeImage(q.id), "Gagal menghapus gambar", "Gambar dihapus"),
      onUpload: async (file: File) => {
        const upload = await fileToSoalUpload(file)
        if (upload === null) toast({ variant: "error", title: "File gambar tidak valid" })
        else change(api.questions.uploadImage(q.id, upload), "Unggah gagal")
      }
    }
  }

  const regenerate = async (id: string, input: RegenerateQuestionInput = {}) => {
    const original = find(id)
    if (original) snapshots.current[id] ??= { ...original, status: statuses[id] ?? original.status }
    lastInputs.current[id] = input
    setRegeneratingIds((prev) => withId(prev, id))
    const ok = await request(api.questions.regenerate(id, input), {
      failure: "Gagal mengganti soal",
      onFail: () => setFailedIds((prev) => withId(prev, id)),
      onDone: (server) => {
        examDraftStore.replaceQuestion(id, server)
        setUndoableIds((prev) => withId(prev, id, original !== null && original.generationFailed !== true))
        putStatus(id, mode === "fast" ? fastModeStatus(server) : "pending")
        forget(id)
        fresh.mark(id)
        if (!examDraftStore.getSnapshot().questions.some((q) => q.generationFailed === true)) {
          examDraftStore.setGenerationState({ generationIncomplete: false, failedQuestionNumbers: [] })
        }
      }
    })
    setRegeneratingIds((prev) => withId(prev, id, false))
    return ok
  }

  const retryFailed = async () => {
    const ids = Array.from(failedIds)
    if (ids.length === 0) return
    setBatching(true)
    const results = await Promise.all(ids.map((id) => regenerate(id, lastInputs.current[id])))
    setBatching(false)
    const done = results.filter(Boolean).length
    const failed = ids.length - done
    toast(
      failed > 0
        ? {
          variant: "error",
          title: `Berhasil ${done} · Gagal ${failed}`,
          description: "Soal yang masih gagal perlu dicoba ulang satu per satu."
        }
        : { variant: "success", title: `${done} soal berhasil diganti` }
    )
  }

  const askReplace = (id: string, input: RegenerateQuestionInput = {}) => {
    if (failedIds.has(id)) return setReplacing({ id, input: lastInputs.current[id] ?? {} })
    fresh.clear(id)
    setReplacing({ id, input })
  }

  const undo = (id: string) =>
    void undoing.run(api.questions.undoRegenerate(id), {
      failure: "Gagal mengembalikan soal",
      onDone: (restored) => {
        applyServer(restored)
        if (mode === "slow") putStatus(id, restored.status)
        fresh.clear(id)
        cancelFailed(id)
      }
    })

  const values = Object.values(statuses)
  return {
    questions,
    statuses,
    statusOf,
    setStatus,
    acceptAll: () => void acceptAll(),
    isDirty: editedIds.size > 0 || values.includes("rejected") || (mode === "slow" && values.includes("accepted")),
    compose,
    imageControls,
    editing: find(editingId),
    editedIds,
    edit: setEditingId,
    saveEdit,
    isRegenerating,
    regeneratingIds,
    failedIds,
    undoableIds,
    fresh,
    batching,
    regenerate: (id: string) => void regenerate(id),
    retryFailed: () => void retryFailed(),
    cancelFailed,
    askReplace,
    fix: (
      q: Question,
      hint: string
    ) => (hasQuestionVisual(q) ? askReplace(q.id, { hint }) : void regenerate(q.id, { hint })),
    undo,
    replacing: replacing && { question: find(replacing.id), input: replacing.input },
    closeReplace: () => setReplacing(null),
    confirmReplace: (input: RegenerateQuestionInput) => {
      if (!replacing) return
      setReplacing(null)
      void regenerate(replacing.id, input)
    }
  }
}

export type ReviewQuestions = ReturnType<typeof useReviewQuestions>
