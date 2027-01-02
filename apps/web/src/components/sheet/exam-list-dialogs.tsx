import type { useDuplicateExam } from "../../hooks/use-duplicate-exam.js"
import { DuplicateConfirmDialog } from "../dashboard/duplicate-confirm-dialog.js"
import { SheetPreviewDialog } from "./sheet-preview-dialog.js"
import type { useSheetPreview } from "./use-sheet-preview.js"

export function ExamListDialogs({ duplicate, sheetPreview }: {
  duplicate: ReturnType<typeof useDuplicateExam>
  sheetPreview: ReturnType<typeof useSheetPreview>
}) {
  return (
    <>
      {duplicate.confirmingExam && (
        <DuplicateConfirmDialog
          exam={duplicate.confirmingExam}
          onClose={duplicate.close}
          onConfirm={() => void duplicate.confirm()}
          isPending={duplicate.isPending}
        />
      )}
      <SheetPreviewDialog {...sheetPreview.dialogProps} />
    </>
  )
}
