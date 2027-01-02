import type { Question } from "@teacher-exam/shared"
import { Button, Input, Label, Textarea } from "@teacher-exam/ui"
import { useId } from "react"
import { useAction } from "../../hooks/use-action"
import { api } from "../../lib/api"
import { draftContent, isFilled, LETTERS, useQuestionDraft } from "../review/question-edit-dialog.state"
import { AdminDialog, AdminFormFooter } from "./admin-dialog"

export function QuestionEditDialog(
  { examVersion, onClose, onDone, question }: {
    readonly question: Question | null
    readonly examVersion: string
    readonly onClose: () => void
    readonly onDone: () => void
  }
) {
  return (
    <AdminDialog
      open={question !== null}
      onClose={onClose}
      title={`Ubah soal ${question?.number ?? ""}`}
      description="Aturan sama dengan editor guru. Perubahan tercatat di audit dan ditolak bila lembar sudah dikerjakan siswa."
      className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
    >
      {question === null ?
        null :
        (
          <QuestionForm
            key={question.id}
            question={question}
            examVersion={examVersion}
            onClose={onClose}
            onDone={onDone}
          />
        )}
    </AdminDialog>
  )
}

function QuestionForm(
  { examVersion, onClose, onDone, question }: {
    readonly question: Question
    readonly examVersion: string
    readonly onClose: () => void
    readonly onDone: () => void
  }
) {
  const baseId = useId()
  const { draft, setOption, setStatement, setText, toggleKey } = useQuestionDraft(question)
  const { error, pending: busy, run } = useAction()
  const isMcq = question._tag !== "true_false"
  const incomplete = !isFilled(draft)

  const submit = () => {
    const changes = draftContent({
      ...draft,
      text: draft.text.trim(),
      statements: draft.statements.map((s) => ({ text: s.text.trim(), answer: s.answer }))
    })
    return run(() => api.admin.updateQuestion(question.id, { expectedUpdatedAt: examVersion, changes }), () => {
      onClose()
      onDone()
    })
  }

  return (
    <form
      className="mt-2 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!incomplete && !busy) void submit()
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${baseId}-text`}>Teks soal</Label>
        <Textarea
          id={`${baseId}-text`}
          value={draft.text}
          rows={3}
          className="text-base sm:text-sm"
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {isMcq ?
        (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body-sm font-medium text-text-primary">
              Pilihan jawaban {question._tag === "mcq_multi" ? "(boleh lebih dari satu kunci)" : ""}
            </legend>
            {LETTERS.map((letter) => (
              <div key={letter} className="flex items-center gap-2">
                <input
                  type={question._tag === "mcq_single" ? "radio" : "checkbox"}
                  name={`${baseId}-correct`}
                  aria-label={`Kunci ${letter.toUpperCase()}`}
                  checked={draft.correct.includes(letter)}
                  className="size-4 shrink-0 accent-primary-600"
                  onChange={() => toggleKey(letter)}
                />
                <Input
                  aria-label={`Pilihan ${letter.toUpperCase()}`}
                  value={draft.options[letter]}
                  className="text-base sm:text-sm"
                  onChange={(event) => setOption(letter, event.target.value)}
                />
              </div>
            ))}
          </fieldset>
        ) :
        (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body-sm font-medium text-text-primary">Pernyataan benar/salah</legend>
            {draft.statements.map((statement, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  aria-label={`Pernyataan ${index + 1}`}
                  value={statement.text}
                  className="text-base sm:text-sm"
                  onChange={(event) => setStatement(index, { text: event.target.value })}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-label={`Kunci pernyataan ${index + 1}: ${statement.answer ? "Benar" : "Salah"}`}
                  onClick={() => setStatement(index, { answer: !statement.answer })}
                >
                  {statement.answer ? "Benar" : "Salah"}
                </Button>
              </div>
            ))}
          </fieldset>
        )}
      <AdminFormFooter busy={busy} disabled={incomplete} error={error} label="Simpan soal" onCancel={onClose} />
    </form>
  )
}
