import { EXAM_TITLE_MAX_LENGTH } from "@teacher-exam/shared"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label
} from "@teacher-exam/ui"
import { Either } from "effect"
import { PenLine } from "lucide-react"
import { type FormEvent, useId, useState } from "react"
import { api } from "../../lib/api.js"

interface RenameExamProps {
  examId: string
  title: string
  onRenamed: (title: string) => void
  compact?: boolean
}

/** Button and dialog that rename an exam sheet. */
export function RenameExam({ compact = false, examId, onRenamed, title }: RenameExamProps) {
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(title)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const next = value.trim()
  const invalid = next === "" || next.length > EXAM_TITLE_MAX_LENGTH

  function handleOpenChange(isOpen: boolean) {
    setOpen(isOpen)
    setValue(title)
    setFailed(false)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (invalid || saving) return
    setSaving(true)
    setFailed(false)
    const result = await api.exams.patch(examId, { title: next })
    setSaving(false)
    if (Either.isLeft(result)) {
      setFailed(true)
      return
    }
    onRenamed(result.right.title)
    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={compact ? "ghost" : "secondary"}
          size="sm"
          aria-label="Ganti nama"
          title="Ganti nama"
          className={compact ? "w-8 px-0 shrink-0 text-text-tertiary" : "shrink-0"}
        >
          <PenLine size={14} aria-hidden />
          {compact ? null : <span className="ml-1.5">Ganti nama</span>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <DialogHeader>
            <DialogTitle>Ganti nama lembar</DialogTitle>
            <DialogDescription>Maksimal {EXAM_TITLE_MAX_LENGTH} karakter.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={inputId}>Nama lembar</Label>
            <Input
              id={inputId}
              value={value}
              maxLength={EXAM_TITLE_MAX_LENGTH}
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
          {failed ? <p role="alert" className="text-body-sm text-danger-fg">Gagal mengganti nama. Coba lagi.</p> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => handleOpenChange(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={invalid || saving}>
              {saving ? "Menyimpan…" : "Simpan nama"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
