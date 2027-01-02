import type { CreateQuestionInput, ExamWithQuestions, Question } from "@teacher-exam/shared"
import { useToast } from "@teacher-exam/ui"
import { Either } from "effect"
import { type Dispatch, type RefObject, type SetStateAction, useRef, useState } from "react"
import { type ApiClientFailure, clientErrorMessage } from "../lib/api-errors.js"
import { api } from "../lib/api.js"
import { questionComposeApi } from "../lib/api/question-compose.js"
import { examDraftStore, useExamDraft } from "../lib/exam-draft-store.js"
import { matchQuestion } from "../lib/question-render.js"
import type { QuestionStatus } from "../lib/review-config.js"
import { fastModeStatus } from "../lib/review-selectors.js"

export type ComposeDialog =
  | { kind: "closed" }
  | { kind: "add" }
  | { kind: "write"; question: Question }
  | { kind: "delete"; question: Question }

export type MoveDirection = -1 | 1

interface UseQuestionComposeOptions {
  exam: ExamWithQuestions | undefined
  mode: "fast" | "slow"
  locked: boolean
  filtered: boolean
  setStatuses: Dispatch<SetStateAction<Record<string, QuestionStatus>>>
  setFailedRegen: Dispatch<SetStateAction<Set<string>>>
  snapshots: RefObject<Record<string, Question>>
  onWritten: () => void
}

function toInput(question: Question): CreateQuestionInput {
  return matchQuestion<CreateQuestionInput>(question, {
    mcq_single: ({ correct, options, text }) => ({ _tag: "mcq_single", text, options, correct }),
    mcq_multi: ({ correct, options, text }) => ({ _tag: "mcq_multi", text, options, correct }),
    true_false: ({ statements, text }) => ({ _tag: "true_false", text, statements })
  })
}

function isStale(error: ApiClientFailure): boolean {
  return error._tag === "ApiClientError" && (error.status === 409 || error.status === 404)
}

/** Adds, deletes, reorders and hand-writes questions of the draft under review. */
export function useQuestionCompose({
  exam,
  filtered,
  locked,
  mode,
  onWritten,
  setFailedRegen,
  setStatuses,
  snapshots
}: UseQuestionComposeOptions) {
  const { toast } = useToast()
  const { questions } = useExamDraft()
  const [dialog, setDialog] = useState<ComposeDialog>({ kind: "closed" })
  const [busy, setBusy] = useState(false)
  const [announcement, setAnnouncement] = useState("")
  const inFlight = useRef(false)
  const examId = exam?.id ?? ""
  const enabled = exam?.status === "draft" && exam.userId !== undefined

  const apply = (next: ReadonlyArray<Question>, writtenId?: string) => {
    const failedQuestionNumbers = next.filter((q) => q.generationFailed === true).map((q) => q.number)
    examDraftStore.setQuestions([...next])
    examDraftStore.setGenerationState({ generationIncomplete: failedQuestionNumbers.length > 0, failedQuestionNumbers })
    setStatuses((prev) =>
      Object.fromEntries(next.map((q): [string, QuestionStatus] => {
        if (q.id === writtenId) return [q.id, "accepted"]
        const seeded = mode === "fast" ? fastModeStatus(q) : q.status
        return [q.id, prev[q.id] ?? seeded]
      }))
    )
    setFailedRegen((prev) => new Set(next.map((q): string => q.id).filter((id) => prev.has(id) && id !== writtenId)))
    const kept: Record<string, Question> = {}
    for (const q of next) {
      const snapshot = snapshots.current[q.id]
      if (snapshot && q.id !== writtenId) kept[q.id] = { ...snapshot, number: q.number }
    }
    snapshots.current = kept
  }

  const run = async <A>(
    failureTitle: string,
    request: () => Promise<Either.Either<A, ApiClientFailure>>,
    onDone: (value: A) => void
  ) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      const result = await request()
      if (Either.isRight(result)) {
        onDone(result.right)
        return
      }
      toast({ variant: "error", title: failureTitle, description: clientErrorMessage(result.left) })
      if (isStale(result.left)) {
        const fresh = await api.exams.get(examId)
        if (Either.isRight(fresh)) apply(fresh.right.questions)
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const close = () => setDialog({ kind: "closed" })

  const finishWriting = (next: ReadonlyArray<Question>, id: string | undefined, title: string) => {
    apply(next, id)
    close()
    onWritten()
    toast({ variant: "success", title })
  }

  const save = async (question: Question) => {
    const input = toInput(question)
    if (dialog.kind === "write") {
      const { id } = dialog.question
      await run(
        "Gagal menyimpan soal",
        () => api.questions.patch(id, { ...input, status: "accepted" }),
        (saved) =>
          finishWriting(
            examDraftStore.getSnapshot().questions.map((q) => q.id === id ? saved : q),
            id,
            "Soal disimpan"
          )
      )
    } else if (dialog.kind === "add") {
      await run(
        "Gagal menambah soal",
        () => questionComposeApi.add(examId, input),
        (sheet) => finishWriting(sheet.questions, sheet.questions.at(-1)?.id, "Soal ditambahkan")
      )
    }
  }

  const confirmDelete = async () => {
    if (dialog.kind !== "delete") return
    const { id, number } = dialog.question
    close()
    await run("Gagal menghapus soal", () => questionComposeApi.remove(id), (sheet) => {
      apply(sheet.questions)
      toast({ variant: "success", title: `Soal ${number} dihapus` })
    })
  }

  const move = async (id: string, direction: MoveDirection) => {
    const ids = examDraftStore.getSnapshot().questions.map((q) => q.id)
    const from = ids.findIndex((other) => other === id)
    const moved = ids[from]
    const neighbour = ids[from + direction]
    if (moved === undefined || neighbour === undefined) return
    ids[from] = neighbour
    ids[from + direction] = moved
    await run("Gagal memindahkan soal", () => questionComposeApi.reorder(examId, ids), (sheet) => {
      apply(sheet.questions)
      setAnnouncement(`Soal ${from + 1} dipindah ke nomor ${from + direction + 1}`)
    })
  }

  return {
    enabled,
    examId,
    subject: exam?.subject ?? undefined,
    questions,
    dialog,
    busy,
    locked,
    filtered,
    announcement,
    close,
    save,
    confirmDelete,
    move,
    openAdd: () => setDialog({ kind: "add" }),
    openWrite: (question: Question) => setDialog({ kind: "write", question }),
    askDelete: (question: Question) => setDialog({ kind: "delete", question })
  }
}

export type QuestionCompose = ReturnType<typeof useQuestionCompose>
