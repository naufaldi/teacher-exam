import type { AnswerLetter, ExamSubject, Question } from "@teacher-exam/shared"
import { detectBrokenMatematikaLatex } from "@teacher-exam/shared"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Textarea
} from "@teacher-exam/ui"
import { useRef } from "react"
import { QUESTION_TYPE_OPTIONS } from "../../lib/review-config.js"
import { MathText } from "../math-text.js"
import { SoalImageControls, type SoalImageControlsProps } from "../soal-image-controls.js"
import { SoalImageView } from "../soal-image-view.js"
import {
  buildUpdated,
  getPreviewText,
  insertSnippet,
  isValidDraft,
  LETTERS,
  MATH_INSERTS,
  useQuestionDraft
} from "./question-edit-dialog.state.js"

export interface QuestionEditDialogProps {
  question: Question
  subject?: ExamSubject | undefined
  onClose: () => void
  onSave: (updated: Question) => void
  imageControls?: SoalImageControlsProps
  compose?: { title: string; saving: boolean }
}

function TeacherPreviewBlock({ option = false, testId, text }: { text: string; testId: string; option?: boolean }) {
  const Body = option ? "div" : "p"
  return (
    <div
      className={`rounded-sm border border-border-default bg-kertas-50 min-w-0 ${
        option ? "px-2.5 py-2 min-h-10 flex flex-col justify-center" : "p-3 flex-1"
      }`}
      data-testid={testId}
    >
      <p className={`text-caption font-medium text-text-tertiary ${option ? "mb-1" : "mb-2"}`}>
        Pratinjau tampilan guru
      </p>
      <Body className={`${option ? "text-body-sm" : "text-body"} text-text-primary whitespace-pre-line`}>
        <MathText text={text} />
      </Body>
    </div>
  )
}

/**
 * Modal for editing a single soal — supports mcq_single, mcq_multi, true_false.
 * Used by both Fast Track ("Edit cepat") and Slow Track ("Edit") flows.
 */
export function QuestionEditDialog(
  { compose, imageControls, onClose, onSave, question, subject }: QuestionEditDialogProps
) {
  const { draft, setOption, setStatement, setText, switchType, toggleKey } = useQuestionDraft(question)
  const textAreaRef = useRef<HTMLTextAreaElement>(null)
  const isMatematika = subject === "matematika"
  const brokenIssues = isMatematika ? detectBrokenMatematikaLatex(draft.text) : []
  const isValid = isValidDraft(draft)
  const multiple = draft.type === "mcq_multi"

  const handleInsert = (snippet: string) => {
    const textarea = textAreaRef.current
    if (textarea === null) return
    const { cursor, next } = insertSnippet(textarea, draft.text, snippet)
    setText(next)
    requestAnimationFrame(() => {
      textarea.focus()
      textarea.setSelectionRange(cursor, cursor)
    })
  }

  const handleSave = () => {
    if (isValid) onSave(buildUpdated(question, { ...draft, text: getPreviewText(draft.text, isMatematika) }))
  }

  const optionList = (
    <div className="space-y-2">
      {LETTERS.map((letter) => {
        const isCorrect = draft.correct.includes(letter)
        const inputId = `${multiple ? "multi-opt" : "opt"}-${letter}`
        const label = `Tandai pilihan ${letter.toUpperCase()} sebagai jawaban benar`
        return (
          <div
            key={letter}
            className={`p-3 rounded-sm border transition-colors ${
              isCorrect ? "border-success-border bg-success-bg" : "border-border-default bg-bg-surface"
            }`}
          >
            <div className="flex items-start gap-3">
              {multiple ?
                (
                  <input
                    type="checkbox"
                    id={inputId}
                    checked={isCorrect}
                    onChange={() => toggleKey(letter)}
                    className="mt-2.5 h-4 w-4 rounded border-border-default"
                    aria-label={label}
                  />
                ) :
                <RadioGroupItem value={letter} id={inputId} className="mt-2.5" aria-label={label} />}
              <Label
                htmlFor={inputId}
                className={`font-mono font-semibold text-body-sm shrink-0 w-5 cursor-pointer ${
                  multiple ? "mt-1.5" : "mt-2"
                }`}
              >
                {letter.toUpperCase()}.
              </Label>
              <div className="flex-1 min-w-0 space-y-2">
                <Input value={draft.options[letter]} onChange={(e) => setOption(letter, e.target.value)} />
                <TeacherPreviewBlock
                  text={getPreviewText(draft.options[letter], isMatematika)}
                  testId={`edit-option-preview-${letter}`}
                  option
                />
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <Dialog open onOpenChange={() => onClose()}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Badge variant="secondary">Soal #{question.number}</Badge>
            {question.topic !== null ? <span className="text-caption text-text-tertiary">{question.topic}</span> : null}
          </div>
          <DialogTitle className="text-h3">{compose?.title ?? "Edit soal"}</DialogTitle>
          <DialogDescription>
            Perubahan akan langsung tersimpan ke draft lembar saat Anda klik Simpan.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {compose ?
            (
              <div role="group" aria-label="Jenis soal" className="flex flex-wrap gap-2">
                {QUESTION_TYPE_OPTIONS.map(({ label, value }) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={draft.type === value ? "primary" : "secondary"}
                    aria-pressed={draft.type === value}
                    onClick={() => {
                      if (value !== draft.type) switchType(value)
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            ) :
            null}
          <div className="space-y-1.5">
            <Label htmlFor="q-text">Teks soal</Label>
            {isMatematika ?
              (
                <div className="flex flex-wrap gap-2" data-testid="math-insert-bar">
                  {MATH_INSERTS.map((item) => (
                    <Button
                      key={item.label}
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label={item.ariaLabel}
                      onClick={() => handleInsert(item.snippet)}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
              ) :
              null}
            <Textarea
              ref={textAreaRef}
              id="q-text"
              value={draft.text}
              onChange={(e) => setText(e.target.value)}
              rows={5}
            />
            {question.image ? <SoalImageView image={question.image} printSafe={false} /> : null}
            {imageControls ? <SoalImageControls {...imageControls} /> : null}
            <p className="text-caption text-text-tertiary">
              {isMatematika ?
                (
                  <>
                    Notasi matematika memakai $...$.{" "}
                    <a
                      href="/help/notasi-matematika"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary-600 underline underline-offset-2 hover:text-primary-700"
                    >
                      Panduan notasi matematika ↗
                    </a>
                  </>
                ) :
                (
                  "Pratinjau tampilan guru di bawah."
                )}
            </p>
            {brokenIssues.length > 0 ?
              (
                <div
                  className="rounded-sm border border-warning-border bg-warning-bg px-3 py-2 text-caption text-warning-fg"
                  data-testid="broken-math-warning"
                  role="alert"
                >
                  Notasi terdeteksi rusak: {brokenIssues.join(", ")}. Gunakan tombol simbol di atas atau lihat panduan.
                </div>
              ) :
              null}
            <TeacherPreviewBlock text={getPreviewText(draft.text, isMatematika)} testId="edit-question-preview" />
          </div>

          {draft.type === "true_false" ?
            (
              <div className="space-y-3">
                <Label>Pernyataan (Benar/Salah)</Label>
                <div className="space-y-3">
                  {draft.statements.map((s, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-3 p-3 rounded-sm border border-border-default bg-bg-surface"
                    >
                      <span className="font-mono text-caption shrink-0 w-5">{idx + 1}.</span>
                      <Input
                        value={s.text}
                        onChange={(e) => setStatement(idx, { text: e.target.value })}
                        className="flex-1"
                        placeholder={`Pernyataan ${idx + 1}`}
                      />
                      <RadioGroup
                        value={String(s.answer)}
                        onValueChange={(v) => setStatement(idx, { answer: v === "true" })}
                        className="flex gap-3"
                      >
                        {["Benar", "Salah"].map((name) => {
                          const id = `stmt-${idx}-${name === "Benar"}`
                          return (
                            <div key={id} className="flex items-center gap-1.5">
                              <RadioGroupItem
                                value={String(name === "Benar")}
                                id={id}
                                aria-label={`Pernyataan ${idx + 1} ${name}`}
                              />
                              <Label htmlFor={id} className="text-body-sm cursor-pointer">{name[0]}</Label>
                            </div>
                          )
                        })}
                      </RadioGroup>
                    </div>
                  ))}
                </div>
              </div>
            ) :
            (
              <div className="space-y-3">
                <Label>{multiple ? "Pilihan jawaban (pilih 2–3 jawaban benar)" : "Pilihan jawaban"}</Label>
                {multiple ?
                  optionList :
                  (
                    <RadioGroup value={draft.correct[0] ?? "a"} onValueChange={(v) => toggleKey(v as AnswerLetter)}>
                      {optionList}
                    </RadioGroup>
                  )}
                <p className="text-caption text-text-tertiary">
                  {multiple ? "Jawaban benar:" : "Jawaban benar saat ini:"}{" "}
                  <span className="font-mono font-semibold text-success-fg">
                    {draft.correct.map((l) => l.toUpperCase()).join(", ") || "—"}
                  </span>
                  {multiple ? " (pilih 2–3)" : null}
                </p>
              </div>
            )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={handleSave} disabled={!isValid || compose?.saving === true}>
            {compose ? (compose.saving ? "Menyimpan..." : "Simpan soal") : "Simpan perubahan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
