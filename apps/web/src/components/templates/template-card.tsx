import type { ExamTemplate } from "@teacher-exam/shared"
import { resolveExamSubjectLabel } from "@teacher-exam/shared"
import { Badge, Button } from "@teacher-exam/ui"
import { Pencil, Sparkles, Trash2 } from "lucide-react"
import { EXAM_TYPE_LABEL_MAP, KESULITAN_LABELS, SOURCE_MODE_LABELS } from "../../lib/generate-exam-config.js"

interface TemplateCardProps {
  template: ExamTemplate
  onApply: () => void
  onRename: () => void
  onDelete: () => void
}

/** One saved Generate template with its summary and actions. */
export function TemplateCard({ onApply, onDelete, onRename, template }: TemplateCardProps) {
  const { config } = template
  const subject = resolveExamSubjectLabel({
    subject: config.subject ?? null,
    subjectLabel: config.subjectLabel ?? null
  })
  return (
    <li
      aria-label={template.name}
      className="flex flex-col gap-3 rounded-lg border border-border-default bg-bg-surface p-4 md:p-5"
    >
      <div className="min-w-0">
        <h2 className="text-h3 font-semibold text-text-primary break-words">{template.name}</h2>
        <p className="text-body-sm text-text-secondary">{subject} · Kelas {config.grade}</p>
        {template.description ? <p className="mt-1 text-body-sm text-text-tertiary">{template.description}</p> : null}
      </div>
      <p className="text-body-sm text-text-primary break-words line-clamp-3">
        {config.sourceMode === "pdf_guru" && config.freeTopic ? config.freeTopic : config.topics.join(", ")}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="secondary">{SOURCE_MODE_LABELS[config.sourceMode ?? "default"]}</Badge>
        {config.examType !== undefined
          ? <Badge variant="secondary">{EXAM_TYPE_LABEL_MAP[config.examType]}</Badge>
          : null}
        {config.totalSoal !== undefined ? <Badge variant="secondary">{config.totalSoal} soal</Badge> : null}
        <Badge variant="secondary">{KESULITAN_LABELS[config.difficulty]}</Badge>
      </div>
      {template.usageCount > 0 ?
        <p className="text-caption text-text-tertiary">Dipakai {template.usageCount} kali</p> :
        null}
      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        <Button type="button" size="sm" onClick={onApply}>
          <Sparkles size={14} aria-hidden="true" />
          Pakai template
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onRename}>
          <Pencil size={14} aria-hidden="true" />
          Ganti nama
        </Button>
        <Button type="button" size="sm" variant="ghost" className="text-danger-fg" onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
          Hapus
        </Button>
      </div>
    </li>
  )
}
