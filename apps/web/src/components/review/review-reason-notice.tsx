import type { Question } from "@teacher-exam/shared"
import { Button } from "@teacher-exam/ui"
import { AlertTriangle, Wand2 } from "lucide-react"
import { REGENERATE_HINT_MAX } from "../../lib/review-config.js"
import { needsCurriculumReview } from "./curriculum-validation-badge.js"

export interface ReviewReasonNoticeProps {
  question: Question
  disabled: boolean
  onFix: (hint: string) => void
}

function reviewReason(question: Question): string {
  const reason = question.validationReason?.trim() ?? ""
  const extra = (question.qualityFindings ?? [])
    .map((f) => f.message.trim())
    .filter((message) => !reason.includes(message))
  return [reason, ...extra].filter((part) => part.length > 0).join(" ") || "Soal ini perlu ditinjau ulang."
}

/** Shows inline why a question needs review, with a one-tap action to replace it using that reason. */
export function ReviewReasonNotice({ disabled, onFix, question }: ReviewReasonNoticeProps) {
  if (question.generationFailed === true || !needsCurriculumReview(question.validationStatus)) return null
  const reason = reviewReason(question)
  const tone = question.validationStatus === "invalid"
    ? "border-danger-border bg-danger-bg text-danger-fg"
    : "border-warning-border bg-warning-bg text-warning-fg"

  return (
    <div
      className={`flex flex-col items-start gap-2 rounded-sm border px-3 py-2 text-body-sm ${tone}`}
      data-testid={`review-reason-${question.number}`}
    >
      <p className="flex items-start gap-2 min-w-0 break-words">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
        <span className="min-w-0 whitespace-pre-line">{reason}</span>
      </p>
      <Button
        size="sm"
        variant="secondary"
        className="h-auto min-h-8 py-1 whitespace-normal text-left bg-bg-surface"
        disabled={disabled}
        onClick={() => onFix(reason.slice(0, REGENERATE_HINT_MAX))}
        data-testid={`fix-question-${question.number}`}
      >
        <Wand2 className="h-3.5 w-3.5 mr-1.5 shrink-0" aria-hidden />
        Ganti dengan perbaikan ini
      </Button>
    </div>
  )
}
