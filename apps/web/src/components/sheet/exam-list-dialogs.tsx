import type { Exam } from "@teacher-exam/shared"
import { DuplicateConfirmDialog } from "../dashboard/duplicate-confirm-dialog.js"
import { SheetPreviewDialog } from "./sheet-preview-dialog.js"

type DuplicateState = {
  readonly confirmingExam: Exam | null
  readonly isPending: boolean
  readonly close: () => void
  readonly confirm: () => Promise<void>
}

type SheetPreviewState = {
  readonly previewExamId: string | null
  readonly previewTitle: string | undefined
  readonly previewOpen: boolean
  readonly closePreview: () => void
}

export function ExamListDialogs(
  { duplicate, sheetPreview }: { duplicate: DuplicateState; sheetPreview: SheetPreviewState }
) {
  return (
    <>
      {duplicate.confirmingExam && (
        <DuplicateConfirmDialog
          exam={duplicate.confirmingExam}
          open={true}
          onOpenChange={(open) => {
            if (!open) duplicate.close()
          }}
          onConfirm={() => {
            void duplicate.confirm()
          }}
          isPending={duplicate.isPending}
        />
      )}

      <SheetPreviewDialog
        examId={sheetPreview.previewExamId}
        {...(sheetPreview.previewTitle ? { title: sheetPreview.previewTitle } : {})}
        open={sheetPreview.previewOpen}
        onClose={sheetPreview.closePreview}
      />
    </>
  )
}
