import type { Question, QuestionType, RegenerateDirection, RegenerateQuestionInput } from "@teacher-exam/shared"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Label,
  Textarea
} from "@teacher-exam/ui"
import { AlertTriangle, RefreshCw } from "lucide-react"
import { useState } from "react"
import {
  hasQuestionVisual,
  QUESTION_TYPE_OPTIONS,
  REGENERATE_DIRECTIONS,
  REGENERATE_HINT_MAX
} from "../../lib/review-config.js"

interface TolakRegenerateDialogProps {
  replacing: { question: Question | null; input: RegenerateQuestionInput } | null
  onConfirm: (input: RegenerateQuestionInput) => void
  onClose: () => void
}

/** Collects a direction, question type and free-text hint before AI replaces one question. */
export function TolakRegenerateDialog({ onClose, onConfirm, replacing }: TolakRegenerateDialogProps) {
  return (
    <AlertDialog open={replacing !== null} onOpenChange={() => onClose()}>
      <AlertDialogContent
        className="w-[calc(100%-2rem)] max-w-md max-h-[90dvh] overflow-y-auto p-4 sm:p-6"
        data-testid="regenerate-dialog"
      >
        <RegenerateForm
          question={replacing?.question ?? null}
          initialInput={replacing?.input ?? {}}
          onConfirm={onConfirm}
        />
      </AlertDialogContent>
    </AlertDialog>
  )
}

function RegenerateForm({ initialInput, onConfirm, question }: {
  question: Question | null
  initialInput: RegenerateQuestionInput
  onConfirm: (input: RegenerateQuestionInput) => void
}) {
  const originalType: QuestionType = question?.intendedType ?? question?._tag ?? "mcq_single"
  const [hint, setHint] = useState(initialInput.hint ?? "")
  const [direction, setDirection] = useState<RegenerateDirection | undefined>(initialInput.direction)
  const [type, setType] = useState<QuestionType>(initialInput.type ?? originalType)

  const handleConfirm = () => {
    const trimmed = hint.trim()
    onConfirm({
      ...(trimmed.length > 0 ? { hint: trimmed } : {}),
      ...(direction !== undefined ? { direction } : {}),
      ...(type !== originalType ? { type } : {})
    })
  }

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          Ganti {question ? `soal #${question.number}` : "soal ini"}?
        </AlertDialogTitle>
        <AlertDialogDescription>
          AI akan membuat soal pengganti. Pilih arahan atau tulis petunjuk jika ingin mengarahkan AI.
        </AlertDialogDescription>
      </AlertDialogHeader>

      <div className="space-y-4">
        {question && hasQuestionVisual(question) ?
          (
            <p
              className="flex items-start gap-2 rounded-sm border border-warning-border bg-warning-bg px-3 py-2 text-body-sm text-warning-fg"
              data-testid="regenerate-image-warning"
            >
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
              <span>
                Gambar pada soal ini akan dihapus. Anda bisa memulihkannya lewat &ldquo;Kembalikan soal
                sebelumnya&rdquo;.
              </span>
            </p>
          ) :
          null}

        {question?.generationFailed !== true ?
          (
            <div role="group" aria-label="Arahan penggantian" className="flex flex-wrap gap-2">
              {REGENERATE_DIRECTIONS.map(({ label, value }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={direction === value}
                  data-testid={`regenerate-direction-${value}`}
                  onClick={() => setDirection(direction === value ? undefined : value)}
                  className={`rounded-pill border px-3 py-1.5 text-body-sm transition-colors ${
                    direction === value
                      ? "border-primary-600 bg-primary-50 text-primary-700 font-medium"
                      : "border-border-ui bg-bg-surface text-text-secondary hover:bg-bg-muted"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) :
          null}

        <div className="space-y-1.5">
          <Label htmlFor="regenerate-type">Jenis soal</Label>
          <select
            id="regenerate-type"
            data-testid="regenerate-type"
            value={type}
            onChange={(e) => setType(e.target.value as QuestionType)}
            className="h-10 w-full rounded-xs border border-border-ui bg-bg-surface px-3 text-body-sm text-text-primary"
          >
            {QUESTION_TYPE_OPTIONS.map(({ label, value }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>

        <Textarea
          value={hint}
          onChange={(e) => setHint(e.target.value)}
          maxLength={REGENERATE_HINT_MAX}
          aria-label="Petunjuk untuk AI"
          placeholder="Petunjuk untuk AI (opsional) — mis. 'gunakan contoh di pasar'"
          rows={3}
          data-testid="regenerate-hint"
        />
      </div>

      <AlertDialogFooter>
        <AlertDialogCancel>Batal</AlertDialogCancel>
        <AlertDialogAction autoFocus onClick={handleConfirm} data-testid="regenerate-confirm">
          <RefreshCw className="h-4 w-4 mr-2" aria-hidden />
          Ganti
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  )
}
