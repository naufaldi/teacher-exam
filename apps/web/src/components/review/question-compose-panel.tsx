import type { Question } from "@teacher-exam/shared"
import { brandExamId, brandQuestionId, MAX_SHEET_QUESTIONS } from "@teacher-exam/shared"
import { Button } from "@teacher-exam/ui"
import { Plus } from "lucide-react"
import type { QuestionCompose } from "../../hooks/use-question-compose.js"
import { QuestionEditDialog } from "./question-edit-dialog.js"
import { ReviewConfirmDialog } from "./review-confirm-dialog.js"

function blankQuestion(examId: string, number: number, failed?: Question): Question {
  return {
    _tag: "mcq_single",
    id: failed?.id ?? brandQuestionId("new-question"),
    examId: brandExamId(examId),
    number,
    text: "",
    options: { a: "", b: "", c: "", d: "" },
    correct: "a",
    topic: failed?.topic ?? null,
    difficulty: failed?.difficulty ?? null,
    status: "accepted",
    validationStatus: null,
    validationReason: null,
    ...(failed?.image ? { image: failed.image } : {}),
    createdAt: failed?.createdAt ?? ""
  }
}

/** "Tambah soal" action below the question list, with the editor and delete confirmation it shares. */
export function QuestionComposePanel({ compose }: { compose: QuestionCompose }) {
  if (!compose.enabled) return null
  const { busy, dialog, questions } = compose
  const atMaximum = questions.length >= MAX_SHEET_QUESTIONS
  const closeEditor = () => {
    if (!busy) compose.close()
  }
  const editor = dialog.kind === "add"
    ? { title: "Tambah soal", question: blankQuestion(compose.examId, questions.length + 1) }
    : dialog.kind === "write"
    ? { title: "Tulis soal sendiri", question: blankQuestion(compose.examId, dialog.question.number, dialog.question) }
    : null

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="secondary"
        disabled={atMaximum || compose.locked || busy}
        aria-describedby={atMaximum ? "compose-max-limit" : undefined}
        onClick={compose.openAdd}
      >
        <Plus className="h-4 w-4" aria-hidden /> Tambah soal
      </Button>
      {atMaximum ?
        (
          <p id="compose-max-limit" className="text-body-sm text-text-tertiary">
            Lembar maksimal {MAX_SHEET_QUESTIONS} soal. Hapus satu soal untuk menambah yang baru.
          </p>
        ) :
        null}
      {compose.filtered ?
        <p className="text-caption text-text-tertiary">Matikan filter untuk mengubah urutan soal.</p> :
        null}
      <p className="sr-only" aria-live="polite">{compose.announcement}</p>

      {editor !== null ?
        (
          <QuestionEditDialog
            question={editor.question}
            subject={compose.subject}
            onClose={closeEditor}
            onSave={(question) => void compose.save(question)}
            compose={{ title: editor.title, saving: busy }}
          />
        ) :
        null}

      <ReviewConfirmDialog
        open={dialog.kind === "delete"}
        title={`Hapus soal ${dialog.kind === "delete" ? dialog.question.number : ""}?`}
        description="Soal ini dihapus permanen dan nomor soal berikutnya akan disesuaikan."
        action="Hapus soal"
        danger
        onConfirm={() => void compose.confirmDelete()}
        onClose={compose.close}
      />
    </div>
  )
}
