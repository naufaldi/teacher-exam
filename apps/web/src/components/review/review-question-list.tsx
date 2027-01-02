import type { McqMultiQuestion, McqSingleQuestion, Question } from "@teacher-exam/shared"
import { Badge, Button, Card, CardContent } from "@teacher-exam/ui"
import { CheckCircle2, type LucideIcon, Pencil, RefreshCw, Undo2, XCircle } from "lucide-react"
import type { ComponentProps } from "react"
import { matchQuestion } from "../../lib/question-render.js"
import { STATUS_BORDER } from "../../lib/review-config.js"
import { fastModeSummary, isQualityPending, needsCurriculumReview } from "../../lib/review-selectors.js"
import { FigureSvg } from "../figure-svg.js"
import { MathText } from "../math-text.js"
import { SoalImageControls } from "../soal-image-controls.js"
import { SoalImageView } from "../soal-image-view.js"
import { QuestionComposeControls } from "./question-compose-controls.js"
import { LETTERS } from "./question-edit-dialog.state.js"
import { CurriculumValidationBadge, FastModeBadges, ReviewFastModeLegend } from "./review-badges.js"
import { ReviewReasonNotice } from "./review-reason-notice.js"
import type { ReviewQuestions } from "./use-review-questions.js"

type ItemProps = { q: Question; review: ReviewQuestions }
type ListProps = { visible: ReadonlyArray<Question>; review: ReviewQuestions; onSwitch: () => void }

function Action({ children, icon: Icon, spin = false, ...props }: ComponentProps<typeof Button> & {
  icon: LucideIcon
  spin?: boolean
}) {
  return (
    <Button size="sm" variant="ghost" {...props}>
      <Icon className={`h-3.5 w-3.5 mr-1.5 ${spin ? "animate-spin" : ""}`} aria-hidden />
      {children}
    </Button>
  )
}

function AcceptAction(props: ComponentProps<typeof Button>) {
  return (
    <Action icon={CheckCircle2} variant="secondary" className="text-success-fg border-success-border" {...props}>
      Terima
    </Action>
  )
}

function ReplaceAction({ q, review }: ItemProps) {
  const loading = review.regeneratingIds.has(q.id)
  return (
    <Action
      icon={RefreshCw}
      spin={loading}
      disabled={review.isRegenerating}
      onClick={() => review.askReplace(q.id)}
      aria-busy={loading ? "true" : undefined}
      data-testid={`replace-question-${q.number}`}
    >
      {loading ? "Mengganti…" : review.failedIds.has(q.id) ? "Coba lagi" : "Ganti soal"}
    </Action>
  )
}

function UndoAction({ q, review }: ItemProps) {
  if (!review.undoableIds.has(q.id)) return null
  return (
    <Action
      icon={Undo2}
      disabled={review.isRegenerating || review.imageControls(q).busy}
      onClick={() => review.undo(q.id)}
      data-testid={`undo-replace-${q.number}`}
    >
      Kembalikan soal sebelumnya
    </Action>
  )
}

function SourcePage({ className = "", q }: { q: Question; className?: string }) {
  if (q.sourcePage === undefined) return null
  return (
    <span data-testid={`source-page-${q.number}`} className={`text-caption text-text-tertiary ${className}`}>
      Hal. {q.sourcePage}
    </span>
  )
}

function Visuals({ q }: { q: Question }) {
  return (
    <>
      {q.figure ? <FigureSvg figure={q.figure} /> : null}
      {q.image ? <SoalImageView image={q.image} printSafe={false} /> : null}
    </>
  )
}

function FastRow({ q, review }: ItemProps) {
  const failed = q.generationFailed === true
  const pending = isQualityPending(q, review.statuses[q.id])
  const loading = review.regeneratingIds.has(q.id)
  const retry = review.failedIds.has(q.id)
  return (
    <div
      data-testid={failed ? `fast-failed-row-${q.number}` : undefined}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors ${
        failed
          ? "bg-danger-bg/40 border-l-4 border-l-danger-solid"
          : pending
          ? "bg-warning-bg/40 border-l-4 border-l-warning-solid"
          : "hover:bg-kertas-50"
      }`}
    >
      <span className="text-caption text-text-tertiary font-mono w-6 shrink-0">{q.number}.</span>
      <SourcePage q={q} className="shrink-0" />
      <div className="flex-1 min-w-0 basis-[calc(100%-2.25rem)] sm:basis-0 space-y-1">
        {failed ? <span className="text-caption font-medium text-danger-fg">Gagal dibuat</span> : null}
        <p className="text-body-sm text-text-primary min-w-0 break-words line-clamp-2 sm:line-clamp-1">
          <MathText text={q.text.split("\n")[0] ?? ""} />
        </p>
        <Visuals q={q} />
      </div>
      <CurriculumValidationBadge question={q} compact />
      {failed ?
        (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant={retry ? "secondary" : "primary"}
              disabled={review.isRegenerating}
              onClick={() => (retry ? review.askReplace(q.id) : review.regenerate(q.id))}
              data-testid={`fast-regenerate-${q.number}`}
              aria-busy={loading ? "true" : undefined}
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} aria-hidden />
              {loading ? "Meregenerate…" : retry ? "Coba lagi" : "Regenerate"}
            </Button>
          </div>
        ) :
        (
          <>
            <div className="flex shrink-0 items-center gap-3 ml-9 sm:ml-0">
              <FastModeBadges question={q} />
              <button
                type="button"
                onClick={() => review.edit(q.id)}
                className="p-1 text-text-tertiary hover:text-text-primary transition-colors shrink-0"
                aria-label={`Edit cepat soal ${q.number}`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
            <div
              className={`basis-full min-w-0 space-y-2 ${
                needsCurriculumReview(q.validationStatus) || pending ? "sm:pl-9" : "pl-6 sm:pl-0 sm:basis-auto"
              }`}
            >
              <ReviewReasonNotice question={q} review={review} />
              <div className="flex flex-wrap items-center gap-2">
                {pending ?
                  (
                    <>
                      <Badge variant="warning" className="text-caption" data-testid={`quality-pending-${q.number}`}>
                        Menunggu persetujuan
                      </Badge>
                      <AcceptAction
                        disabled={loading}
                        onClick={() => review.setStatus(q.id, "accepted")}
                        data-testid={`accept-question-${q.number}`}
                      />
                    </>
                  ) :
                  null}
                <ReplaceAction q={q} review={review} />
                <UndoAction q={q} review={review} />
              </div>
            </div>
          </>
        )}
      <QuestionComposeControls compose={review.compose} question={q} />
    </div>
  )
}

/** Compact list of questions in fast mode. */
export function FastQuestionList({ onSwitch, pendingCount, review, visible }: ListProps & { pendingCount: number }) {
  return (
    <div>
      <ReviewFastModeLegend />
      {pendingCount > 0 ?
        (
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-warning-border bg-warning-bg px-4 py-3 text-body-sm text-warning-fg"
            data-testid="quality-pending-banner"
          >
            <p>
              <span className="font-medium">{pendingCount} soal perlu ditinjau.</span>{" "}
              Terima atau ganti soal tersebut sebelum lanjut ke preview.
            </p>
            <Button
              size="sm"
              variant="secondary"
              disabled={review.isRegenerating}
              onClick={review.acceptAll}
              data-testid="accept-all-flagged"
            >
              Terima semua
            </Button>
          </div>
        ) :
        null}
      <div className="flex items-center justify-between mb-4 mt-4">
        <span className="text-body-sm text-text-secondary">
          {fastModeSummary(review.questions.length, pendingCount)}
        </span>
        <Button variant="ghost" size="sm" onClick={onSwitch}>Switch ke Review Detail</Button>
      </div>
      <div className="max-h-[480px] overflow-y-auto rounded-sm border border-border-default divide-y divide-border-default">
        {visible.map((q) => <FastRow key={q.id} q={q} review={review} />)}
      </div>
    </div>
  )
}

function optionsGrid(q: McqSingleQuestion | McqMultiQuestion) {
  return (
    <div className="grid grid-cols-2 gap-1 mb-4">
      {LETTERS.map((letter) => (
        <div
          key={letter}
          data-testid={`slow-option-${letter}-${q.id}`}
          className={`text-body-sm px-3 py-1.5 rounded-xs flex gap-2 ${
            [q.correct].flat().includes(letter) ? "bg-success-bg text-success-fg font-medium" : "text-text-secondary"
          }`}
        >
          <span className="font-mono text-caption shrink-0">{letter.toUpperCase()}.</span>
          <span>
            <MathText text={q.options[letter]} />
          </span>
        </div>
      ))}
    </div>
  )
}

function SlowActions({ q, review }: ItemProps) {
  const status = review.statusOf(q.id)
  const disabled = review.isRegenerating
  const retry = review.failedIds.has(q.id)
  const askReplace = () => review.askReplace(q.id)
  if (retry) {
    return (
      <>
        <Action icon={RefreshCw} variant="secondary" disabled={disabled} onClick={askReplace}>Coba lagi</Action>
        {q.generationFailed === true ?
          null :
          (
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => review.cancelFailed(q.id)}>
              Batalkan
            </Button>
          )}
      </>
    )
  }
  if (q.generationFailed === true) {
    return (
      <Action
        icon={RefreshCw}
        variant="primary"
        disabled={disabled}
        onClick={() => review.regenerate(q.id)}
        data-testid={`slow-regenerate-${q.number}`}
      >
        Regenerate
      </Action>
    )
  }
  return (
    <>
      {status === "accepted" ?
        <Action icon={Undo2} onClick={() => review.setStatus(q.id, "pending")}>Batalkan terima</Action> :
        <AcceptAction onClick={() => review.setStatus(q.id, "accepted")} />}
      <Action icon={Pencil} disabled={disabled} onClick={() => review.edit(q.id)}>Edit</Action>
      {status === "accepted" ? <ReplaceAction q={q} review={review} /> : null}
      {status === "pending" ?
        (
          <Action
            icon={XCircle}
            className="text-danger-fg hover:text-danger-fg"
            disabled={disabled}
            onClick={askReplace}
          >
            Tolak
          </Action>
        ) :
        null}
    </>
  )
}

function SlowCard({ q, review }: ItemProps) {
  const status = review.statusOf(q.id)
  const failed = q.generationFailed === true
  const retry = review.failedIds.has(q.id)
  return (
    <Card
      className={`relative border-l-4 transition-colors ${
        failed ? "border-l-danger-solid bg-danger-bg/20" : STATUS_BORDER[status]
      }`}
    >
      <CardContent className="p-4">
        {q.validationStatus && !failed ?
          (
            <div className="absolute top-3 right-3">
              <CurriculumValidationBadge question={q} />
            </div>
          ) :
          null}
        {review.regeneratingIds.has(q.id) ?
          (
            <div className="space-y-3" role="status" aria-live="polite">
              <div className="flex items-center gap-2 text-body-sm font-semibold text-text-secondary">
                <RefreshCw className="h-4 w-4 animate-spin" />
                AI sedang mengganti soal...
              </div>
              <div className="animate-pulse space-y-3">
                <div className="h-4 bg-kertas-200 rounded w-3/4" />
                <div className="h-4 bg-kertas-200 rounded w-full" />
              </div>
              <div className="grid grid-cols-2 gap-2 mt-4">
                {LETTERS.map((l) => <div key={l} className="h-8 bg-kertas-100 rounded" />)}
              </div>
            </div>
          ) :
          (
            <>
              <div className="flex items-center gap-2 mb-3">
                <span className="font-mono text-caption text-text-tertiary">{q.number}.</span>
                {q.difficulty && <Badge variant="secondary" className="text-caption">{q.difficulty}</Badge>}
                {q.topic && <span className="text-caption text-text-tertiary">{q.topic}</span>}
                <SourcePage q={q} />
                {review.editedIds.has(q.id) && <Badge variant="secondary" className="text-caption">Diedit</Badge>}
                {review.fresh.has(q.id) && (
                  <Badge
                    variant="secondary"
                    className="text-caption bg-info-bg text-info-fg border-info-border animate-in fade-in"
                  >
                    Soal baru
                  </Badge>
                )}
                {retry && <span className="ml-auto text-caption text-danger-fg">Regenerate gagal</span>}
                {!retry && status === "accepted" && (
                  <span className="ml-auto text-caption text-success-fg flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" /> Diterima
                  </span>
                )}
              </div>
              <p className="text-body text-text-primary mb-3 whitespace-pre-line">
                <MathText text={q.text} />
              </p>
              <Visuals q={q} />
              <SoalImageControls {...review.imageControls(q)} />
              {matchQuestion(q, {
                mcq_single: (mcq) => optionsGrid(mcq),
                mcq_multi: (mcq) => optionsGrid(mcq),
                true_false: (tf) => (
                  <div className="space-y-2 mb-4">
                    {tf.statements.map((s, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-3 px-3 py-2 rounded-xs border border-border-default"
                      >
                        <span className="font-mono text-caption shrink-0 w-5">{idx + 1}.</span>
                        <span className="flex-1 text-body-sm text-text-primary">
                          <MathText text={s.text} />
                        </span>
                        <span
                          className={`font-mono font-semibold text-body-sm px-2 py-0.5 rounded-xs ${
                            s.answer ? "bg-success-bg text-success-fg" : "bg-danger-bg text-danger-fg"
                          }`}
                        >
                          {s.answer ? "B" : "S"}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              })}
              <div className="mb-3 empty:hidden">
                <ReviewReasonNotice question={q} review={review} />
              </div>
              <div className="flex gap-2 flex-wrap">
                <SlowActions q={q} review={review} />
                <UndoAction q={q} review={review} />
                <QuestionComposeControls compose={review.compose} question={q} />
              </div>
            </>
          )}
      </CardContent>
    </Card>
  )
}

/** Full question cards with per-question decisions in detail mode. */
export function SlowQuestionList({ onRetryAll, onSwitch, review, visible }: ListProps & { onRetryAll: () => void }) {
  const { batching, failedIds, isRegenerating, questions } = review
  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <Button
          variant="secondary"
          size="sm"
          disabled={isRegenerating || questions.every((q) => review.statusOf(q.id) === "accepted")}
          onClick={review.acceptAll}
        >
          Terima Semua
        </Button>
        {failedIds.size > 0 && (
          <Button variant="ghost" size="sm" disabled={batching} onClick={onRetryAll}>
            {batching ?
              (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Mengganti...
                </>
              ) :
              `Coba lagi yang gagal (${failedIds.size})`}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onSwitch} className="ml-auto">Switch ke Mode Cepat</Button>
      </div>
      <div className="space-y-4">
        {visible.map((q) => <SlowCard key={q.id} q={q} review={review} />)}
      </div>
    </div>
  )
}
