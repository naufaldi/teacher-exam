import { type Question, questionCorrectLabel, type ValidationStatus } from "@teacher-exam/shared"
import { Badge, Tooltip, TooltipContent, TooltipTrigger } from "@teacher-exam/ui"
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react"
import type { ReactNode } from "react"
import { matchQuestion } from "../../lib/question-render.js"

const VERDICTS = {
  valid: { label: "Sesuai", variant: "success", Icon: CheckCircle2, fallback: "Soal sesuai kurikulum." },
  needs_review: {
    label: "Perlu review",
    variant: "warning",
    Icon: AlertTriangle,
    fallback: "Soal perlu ditinjau ulang terhadap kurikulum."
  },
  invalid: { label: "Tidak sesuai", variant: "danger", Icon: XCircle, fallback: "Soal tidak sesuai kurikulum." }
} as const satisfies Record<ValidationStatus, unknown>

const KEY_CLASS = "font-mono text-caption bg-bg-muted px-1.5 py-0.5 rounded-xs shrink-0"

function WithTooltip({ children, tip }: { children: ReactNode; tip: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">{tip}</TooltipContent>
    </Tooltip>
  )
}

function keysTooltip(letters: ReadonlyArray<string>) {
  const labels = letters.map((l) => l.toUpperCase())
  const last = labels.pop() ?? ""
  return `Jawaban benar: pilihan ${labels.length > 0 ? `${labels.join(", ")} dan ` : ""}${last}`
}

/** Curriculum verdict of a question with its reason in a tooltip. */
export function CurriculumValidationBadge({ compact = false, question }: { question: Question; compact?: boolean }) {
  const status = question.validationStatus
  if (!status || question.generationFailed === true) return null
  const { Icon, fallback, label, variant } = VERDICTS[status]
  const reason = question.validationReason
  return (
    <WithTooltip
      tip={
        <>
          <p className="font-medium">Validasi kurikulum</p>
          <p className="text-white/90">{reason?.trim() ? reason : fallback}</p>
        </>
      }
    >
      <Badge
        variant={variant}
        className={compact ? "text-caption shrink-0 gap-1 cursor-default" : "text-caption gap-1 cursor-default"}
        data-testid={`curriculum-badge-${status}`}
      >
        <Icon className="h-3 w-3" aria-hidden />
        {compact ? label.split(" ")[0] : label}
      </Badge>
    </WithTooltip>
  )
}

/** Answer key and topic of a question in fast mode. */
export function FastModeBadges({ question }: { question: Question }) {
  const label = questionCorrectLabel(question)
  const { topic } = question
  const tip = matchQuestion(question, {
    mcq_single: (q) => keysTooltip([q.correct]),
    mcq_multi: (q) => keysTooltip(q.correct),
    true_false: () => "B = Benar, S = Salah per pernyataan"
  })
  return (
    <>
      <WithTooltip tip={tip}>
        <span
          className={`${KEY_CLASS} cursor-default`}
          data-testid="fast-mode-answer-key-badge"
          aria-label={`Kunci jawaban: ${label}`}
        >
          Kunci {label}
        </span>
      </WithTooltip>
      {topic ?
        (
          <WithTooltip tip={`Topik: ${topic}`}>
            <Badge
              variant="secondary"
              className="text-caption shrink-0 cursor-default"
              data-testid="fast-mode-topic-badge"
              aria-label={`Topik: ${topic}`}
            >
              {topic.split(" ")[0] ?? topic}
            </Badge>
          </WithTooltip>
        ) :
        null}
    </>
  )
}

/** Explains the badges shown in fast mode. */
export function ReviewFastModeLegend() {
  const items = [
    [
      <Badge variant="success" className="text-caption gap-1 shrink-0">
        <CheckCircle2 className="h-3 w-3" aria-hidden />
        Sesuai
      </Badge>,
      "Hasil cek kurikulum otomatis (Penjaga Kurikulum)"
    ],
    [<span className={KEY_CLASS}>Kunci A</span>, "Jawaban benar soal ini"],
    [<Badge variant="secondary" className="text-caption shrink-0">Topik</Badge>, "Materi/kompetensi yang diuji"]
  ] as const
  return (
    <div
      className="rounded-sm border border-info-border bg-info-bg px-4 py-3 text-body-sm text-info-fg"
      data-testid="fast-mode-legend"
    >
      <p className="font-medium mb-2">Keterangan badge</p>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-caption">
        {items.map(([badge, text]) => (
          <li key={text} className="inline-flex items-center gap-2">
            {badge}
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
