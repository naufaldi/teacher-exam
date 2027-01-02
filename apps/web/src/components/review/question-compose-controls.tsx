import { MIN_SHEET_QUESTIONS, type Question } from "@teacher-exam/shared"
import { Button } from "@teacher-exam/ui"
import { ArrowDown, ArrowUp, PenLine, Trash2 } from "lucide-react"
import { useEffect, useRef } from "react"
import type { MoveDirection, QuestionCompose } from "../../hooks/use-question-compose.js"

interface QuestionComposeControlsProps {
  compose: QuestionCompose
  question: Question
}

/** Per-question cluster for moving, deleting and hand-writing a question under review. */
export function QuestionComposeControls({ compose, question }: QuestionComposeControlsProps) {
  const upRef = useRef<HTMLButtonElement>(null)
  const downRef = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<MoveDirection | null>(null)
  const { busy, filtered, locked, questions } = compose
  const index = questions.findIndex((q) => q.id === question.id)
  const atMinimum = questions.length <= MIN_SHEET_QUESTIONS
  const moveBlocked = locked || filtered
  const limitId = `compose-limit-${question.id}`

  useEffect(() => {
    const direction = pendingFocus.current
    if (busy || direction === null) return
    pendingFocus.current = null
    const [same, other] = direction === -1 ? [upRef.current, downRef.current] : [downRef.current, upRef.current]
    const target = same?.disabled ? other : same
    target?.focus()
  }, [busy, index])

  if (!compose.enabled) return null

  const move = (direction: MoveDirection) => {
    if (busy) return
    pendingFocus.current = direction
    void compose.move(question.id, direction)
  }

  const moveClass = "h-10 w-10 sm:h-8 sm:w-8 aria-disabled:opacity-45"

  return (
    <div
      role="group"
      aria-label={`Atur soal ${question.number}`}
      className="ml-auto flex flex-wrap items-center justify-end gap-1"
    >
      {question.generationFailed === true ?
        (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-10 sm:h-8"
            disabled={locked || busy}
            onClick={() => compose.openWrite(question)}
          >
            <PenLine className="h-3.5 w-3.5" aria-hidden /> Tulis sendiri
          </Button>
        ) :
        null}
      <Button
        ref={upRef}
        type="button"
        size="icon"
        variant="ghost"
        className={moveClass}
        aria-label={`Naikkan soal ${question.number}`}
        aria-disabled={busy}
        title="Naikkan"
        disabled={moveBlocked || index <= 0}
        onClick={() => move(-1)}
      >
        <ArrowUp className="h-4 w-4" aria-hidden />
      </Button>
      <Button
        ref={downRef}
        type="button"
        size="icon"
        variant="ghost"
        className={moveClass}
        aria-label={`Turunkan soal ${question.number}`}
        aria-disabled={busy}
        title="Turunkan"
        disabled={moveBlocked || index >= questions.length - 1}
        onClick={() => move(1)}
      >
        <ArrowDown className="h-4 w-4" aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-10 sm:h-8 text-danger-fg"
        aria-label={`Hapus soal ${question.number}`}
        aria-describedby={atMinimum ? limitId : undefined}
        disabled={locked || busy || atMinimum}
        onClick={() => compose.askDelete(question)}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden /> Hapus
      </Button>
      {atMinimum ?
        (
          <p id={limitId} className="basis-full text-right text-caption text-text-tertiary">
            Lembar minimal {MIN_SHEET_QUESTIONS} soal, jadi soal terakhir tidak bisa dihapus.
          </p>
        ) :
        null}
    </div>
  )
}
