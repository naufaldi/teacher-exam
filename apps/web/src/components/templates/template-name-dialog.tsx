import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label
} from "@teacher-exam/ui"
import { type FormEvent, useState } from "react"

interface TemplateNameDialogProps {
  title: string
  description: string
  submitLabel: string
  initialName?: string
  onSubmit: (name: string) => Promise<boolean>
  onClose: () => void
}

/** Asks for a template name; `onSubmit` resolves to false when saving failed. */
export function TemplateNameDialog(
  { description, initialName = "", onClose, onSubmit, submitLabel, title }: TemplateNameDialogProps
) {
  const [name, setName] = useState(initialName)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const trimmed = name.trim()

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (trimmed === "" || saving) return
    setSaving(true)
    setFailed(false)
    const saved = await onSubmit(trimmed)
    if (saved) {
      onClose()
      return
    }
    setSaving(false)
    setFailed(true)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose()
      }}
    >
      <DialogContent>
        <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="template-name">Nama template</Label>
            <Input
              id="template-name"
              value={name}
              maxLength={100}
              placeholder="Contoh: Latihan mingguan kelas 5"
              onChange={(event) => setName(event.target.value)}
            />
            {failed ?
              <p role="alert" className="text-body-sm text-danger-fg">Template gagal disimpan. Coba lagi.</p> :
              null}
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>Batal</Button>
            <Button type="submit" disabled={saving || trimmed === ""}>{saving ? "Menyimpan..." : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
