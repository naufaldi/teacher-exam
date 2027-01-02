import type { Question } from "@teacher-exam/shared"
import { Button, Input, Label, Textarea } from "@teacher-exam/ui"
import { Match } from "effect"
import { useId, useState } from "react"
import { useAction } from "../../hooks/use-action"
import { api } from "../../lib/api"
import { AdminDialog, AdminFormFooter } from "./admin-dialog"

const LETTERS = ["a", "b", "c", "d"] as const
type Letter = (typeof LETTERS)[number]

interface Draft {
  readonly text: string
  readonly options: Record<Letter, string>
  readonly correct: ReadonlyArray<Letter>
  readonly statements: ReadonlyArray<{ readonly text: string; readonly answer: boolean }>
}

function draftOf(question: Question): Draft {
  return Match.value(question).pipe(
    Match.tag("mcq_single", (q) => ({ text: q.text, options: { ...q.options }, correct: [q.correct], statements: [] })),
    Match.tag(
      "mcq_multi",
      (q) => ({ text: q.text, options: { ...q.options }, correct: [...q.correct], statements: [] })
    ),
    Match.tag("true_false", (q) => ({
      text: q.text,
      options: { a: "", b: "", c: "", d: "" },
      correct: [],
      statements: q.statements.map((s) => ({ ...s }))
    })),
    Match.exhaustive
  )
}

function changesOf(question: Question, draft: Draft) {
  return Match.value(question).pipe(
    Match.tag("mcq_single", () => ({
      _tag: "mcq_single" as const,
      text: draft.text.trim(),
      options: draft.options,
      correct: draft.correct[0] ?? "a"
    })),
    Match.tag("mcq_multi", () => ({
      _tag: "mcq_multi" as const,
      text: draft.text.trim(),
      options: draft.options,
      correct: [...draft.correct]
    })),
    Match.tag("true_false", () => ({
      _tag: "true_false" as const,
      text: draft.text.trim(),
      statements: draft.statements.map((s) => ({ text: s.text.trim(), answer: s.answer }))
    })),
    Match.exhaustive
  )
}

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
  const [draft, setDraft] = useState<Draft>(() => draftOf(question))
  const { error, pending: busy, run } = useAction()
  const isMcq = question._tag !== "true_false"
  const isSingle = question._tag === "mcq_single"
  const incomplete = draft.text.trim() === "" ||
    (isMcq && (LETTERS.some((l) => draft.options[l].trim() === "") || draft.correct.length === 0)) ||
    (!isMcq && draft.statements.some((s) => s.text.trim() === ""))

  const toggleCorrect = (letter: Letter) =>
    setDraft((prev) => {
      if (isSingle) return { ...prev, correct: [letter] }
      const has = prev.correct.includes(letter)
      return { ...prev, correct: has ? prev.correct.filter((l) => l !== letter) : [...prev.correct, letter] }
    })

  const submit = () =>
    run(
      () =>
        api.admin.updateQuestion(question.id, { expectedUpdatedAt: examVersion, changes: changesOf(question, draft) }),
      () => {
        onClose()
        onDone()
      }
    )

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
          onChange={(event) => setDraft((prev) => ({ ...prev, text: event.target.value }))}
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
                  onChange={() => toggleCorrect(letter)}
                />
                <Input
                  aria-label={`Pilihan ${letter.toUpperCase()}`}
                  value={draft.options[letter]}
                  className="text-base sm:text-sm"
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, options: { ...prev.options, [letter]: event.target.value } }))}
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
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      statements: prev.statements.map((s, i) => (i === index ? { ...s, text: event.target.value } : s))
                    }))}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-label={`Kunci pernyataan ${index + 1}: ${statement.answer ? "Benar" : "Salah"}`}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      statements: prev.statements.map((s, i) => (i === index ? { ...s, answer: !s.answer } : s))
                    }))}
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
