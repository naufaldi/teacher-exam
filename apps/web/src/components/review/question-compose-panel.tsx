import type { Question, QuestionType } from "@teacher-exam/shared"
import { brandExamId, brandQuestionId, MAX_SHEET_QUESTIONS } from "@teacher-exam/shared"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button
} from "@teacher-exam/ui"
import { Match } from "effect"
import { Plus } from "lucide-react"
import type { QuestionCompose } from "../../hooks/use-question-compose.js"
import { QuestionEditDialog } from "./question-edit-dialog.js"
import type { EditState } from "./question-edit-dialog.state.js"

const TYPE_OPTIONS: ReadonlyArray<{ type: QuestionType; label: string }> = [
  { type: "mcq_single", label: "Pilihan ganda" },
  { type: "mcq_multi", label: "Pilihan ganda kompleks" },
  { type: "true_false", label: "Benar/Salah" }
]

const blankOptions = () => ({ a: "", b: "", c: "", d: "" })

function blankQuestion(examId: string, number: number, failed?: Question): Question {
  return {
    _tag: "mcq_single",
    id: failed?.id ?? brandQuestionId("new-question"),
    examId: brandExamId(examId),
    number,
    text: "",
    options: blankOptions(),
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

function switchType(state: EditState, type: QuestionType): EditState {
  const { text } = state
  const options = "options" in state ? state.options : blankOptions()
  return Match.value(type).pipe(
    Match.when("mcq_single", (): EditState => ({ _tag: "mcq_single", text, options, correct: "a" })),
    Match.when("mcq_multi", (): EditState => ({ _tag: "mcq_multi", text, options, correct: [] })),
    Match.when("true_false", (): EditState => ({
      _tag: "true_false",
      text,
      statements: [0, 1, 2].map(() => ({ text: "", answer: true }))
    })),
    Match.exhaustive
  )
}

function TypePicker({ onChange, state }: { state: EditState; onChange: (state: EditState) => void }) {
  return (
    <div role="group" aria-label="Jenis soal" className="flex flex-wrap gap-2">
      {TYPE_OPTIONS.map(({ label, type }) => (
        <Button
          key={type}
          type="button"
          size="sm"
          variant={state._tag === type ? "primary" : "secondary"}
          aria-pressed={state._tag === type}
          onClick={() => {
            if (type !== state._tag) onChange(switchType(state, type))
          }}
        >
          {label}
        </Button>
      ))}
    </div>
  )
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
            open
            question={editor.question}
            subject={compose.subject}
            onClose={closeEditor}
            onSave={(question) => void compose.save(question)}
            compose={{
              title: editor.title,
              saving: busy,
              typePicker: (state, onChange) => <TypePicker state={state} onChange={onChange} />
            }}
          />
        ) :
        null}

      <AlertDialog
        open={dialog.kind === "delete"}
        onOpenChange={(open: boolean) => {
          if (!open) compose.close()
        }}
      >
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Hapus soal {dialog.kind === "delete" ? dialog.question.number : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Soal ini dihapus permanen dan nomor soal berikutnya akan disesuaikan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              className="bg-danger-solid hover:bg-danger-solid/90 text-white"
              onClick={() => void compose.confirmDelete()}
            >
              Hapus soal
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
