import { displayExamTitle, refreshedExamTitle, type TitledExam } from "@teacher-exam/shared"
import { useState } from "react"
import { useExamDraft } from "../../lib/exam-draft-store.js"
import { RenameExam } from "../shared/rename-exam.js"

/** Shows the sheet title on Review, following date and type edits, with a rename control. */
export function ReviewExamTitle({ exam }: { exam: TitledExam & { readonly id: string } }) {
  const { metadata } = useExamDraft()
  const changes = { examType: metadata.examType, examDate: metadata.examDate || undefined }
  const [saved, setSaved] = useState<TitledExam>(exam)
  const title = displayExamTitle(refreshedExamTitle(saved, changes) ?? saved.title)

  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="font-semibold text-body text-text-primary break-words min-w-0">{title}</p>
      <RenameExam
        examId={exam.id}
        title={title}
        onRenamed={(next) =>
          setSaved({ ...exam, title: next, examType: changes.examType, examDate: changes.examDate ?? null })}
      />
    </div>
  )
}
