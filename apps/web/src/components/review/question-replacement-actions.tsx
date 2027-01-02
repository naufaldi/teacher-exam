import { Badge, Button } from "@teacher-exam/ui"
import { CheckCircle2, RefreshCw, Undo2 } from "lucide-react"

export interface ReplaceQuestionButtonProps {
  questionNumber: number
  loading?: boolean
  failedRetry?: boolean
  disabled: boolean
  onClick: () => void
}

/** Opens the replacement dialog for one question. */
export function ReplaceQuestionButton({
  disabled,
  failedRetry = false,
  loading = false,
  onClick,
  questionNumber
}: ReplaceQuestionButtonProps) {
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={disabled || loading}
      onClick={onClick}
      aria-busy={loading ? "true" : undefined}
      data-testid={`replace-question-${questionNumber}`}
    >
      <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
      {loading ? "Mengganti…" : failedRetry ? "Coba lagi" : "Ganti soal"}
    </Button>
  )
}

export interface UndoReplacementButtonProps {
  questionNumber: number
  disabled: boolean
  onClick: () => void
}

/** Restores the question that was replaced. */
export function UndoReplacementButton({ disabled, onClick, questionNumber }: UndoReplacementButtonProps) {
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={disabled}
      onClick={onClick}
      data-testid={`undo-replace-${questionNumber}`}
    >
      <Undo2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />
      Kembalikan soal sebelumnya
    </Button>
  )
}

export interface QualityPendingActionsProps {
  questionNumber: number
  disabled: boolean
  onAccept: () => void
}

/** Pending marker and accept action for a quality-flagged question in fast mode. */
export function QualityPendingActions({ disabled, onAccept, questionNumber }: QualityPendingActionsProps) {
  return (
    <>
      <Badge variant="warning" className="text-caption" data-testid={`quality-pending-${questionNumber}`}>
        Menunggu persetujuan
      </Badge>
      <Button
        size="sm"
        variant="secondary"
        className="text-success-fg border-success-border"
        disabled={disabled}
        onClick={onAccept}
        data-testid={`accept-question-${questionNumber}`}
      >
        <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />
        Terima
      </Button>
    </>
  )
}

export interface QualityPendingBannerProps {
  count: number
  disabled: boolean
  onAcceptAll: () => void
}

/** Summary of quality-flagged questions awaiting approval in fast mode. */
export function QualityPendingBanner({ count, disabled, onAcceptAll }: QualityPendingBannerProps) {
  if (count === 0) return null
  return (
    <div
      className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-warning-border bg-warning-bg px-4 py-3 text-body-sm text-warning-fg"
      data-testid="quality-pending-banner"
    >
      <p>
        <span className="font-medium">{count} soal perlu ditinjau.</span>{" "}
        Terima atau ganti soal tersebut sebelum lanjut ke preview.
      </p>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={onAcceptAll} data-testid="accept-all-flagged">
        Terima semua
      </Button>
    </div>
  )
}
