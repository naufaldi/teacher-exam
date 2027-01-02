import { duplicateExamTitle, type Exam, resolveExamSubjectLabel } from "@teacher-exam/shared"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@teacher-exam/ui"

interface DuplicateConfirmDialogProps {
  exam: Exam
  onClose: () => void
  onConfirm: () => void
  isPending: boolean
}

export function DuplicateConfirmDialog({ exam, isPending, onClose, onConfirm }: DuplicateConfirmDialogProps) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Duplikat Lembar</DialogTitle>
          <DialogDescription>Lembar baru akan dibuat sebagai draft.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <p className="font-semibold text-text-primary">{duplicateExamTitle(exam)}</p>
          <p className="text-sm text-text-secondary">
            {resolveExamSubjectLabel({ subject: exam.subject, subjectLabel: exam.subjectLabel })} · Kelas {exam.grade}
          </p>
          <p className="text-sm text-text-tertiary">{exam.topics.join(", ")}</p>
          <Badge variant={exam.status === "final" ? "success" : "warning"}>
            {exam.status === "final" ? "Final" : "Draft"}
          </Badge>
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={onClose}
            disabled={isPending}
          >
            Batal
          </Button>
          <Button
            variant="primary"
            onClick={onConfirm}
            disabled={isPending}
          >
            {isPending ? "Menduplikat…" : "Duplikat"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
