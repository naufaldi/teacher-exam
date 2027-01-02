import { Link } from "@tanstack/react-router"
import { Button } from "@teacher-exam/ui"
import { Either, Option } from "effect"
import { BookmarkPlus } from "lucide-react"
import { useState } from "react"
import { api } from "../../lib/api.js"
import { type GenerateFormValues, templateConfigFromForm } from "../../lib/generate-prefill.js"
import { TemplateNameDialog } from "../templates/template-name-dialog.js"

interface SaveTemplateActionProps {
  form: GenerateFormValues
  disabled: boolean
  pendingFile: File | null
  onUploaded: (pdfUploadId: string) => void
}

/** Saves the current Generate setup as a named template. */
export function SaveTemplateAction({ disabled, form, onUploaded, pendingFile }: SaveTemplateActionProps) {
  const [open, setOpen] = useState(false)
  const [savedName, setSavedName] = useState<string | null>(null)
  const config = templateConfigFromForm(form)
  const needsUpload = form.sourceMode !== "default" && form.pdfUploadId === null
  const ready = !disabled && Option.isSome(config) && (!needsUpload || pendingFile !== null)

  async function save(name: string): Promise<boolean> {
    if (Option.isNone(config)) return false
    let toSave = config.value
    if (needsUpload && pendingFile !== null) {
      const upload = await api.pdfUploads.create(pendingFile)
      if (Either.isLeft(upload)) return false
      onUploaded(upload.right.id)
      toSave = { ...toSave, pdfUploadId: upload.right.id }
    }
    const created = await api.templates.create({ name, config: toSave })
    if (Either.isLeft(created)) return false
    setSavedName(created.right.name)
    return true
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 pb-40 md:pb-0">
      <Button
        type="button"
        variant="secondary"
        disabled={!ready}
        onClick={() => {
          setSavedName(null)
          setOpen(true)
        }}
      >
        <BookmarkPlus size={16} aria-hidden="true" />
        Simpan sebagai template
      </Button>
      <p className="text-caption text-text-tertiary" aria-live="polite">
        {savedName !== null ?
          (
            <>
              Template “{savedName}” tersimpan.{" "}
              <Link to="/templates" className="font-medium text-primary-700 underline">Lihat template</Link>
            </>
          ) :
          ready ?
          "Pakai lagi pengaturan ini dari menu Template." :
          "Lengkapi pengaturan untuk menyimpannya sebagai template."}
      </p>
      {open ?
        (
          <TemplateNameDialog
            title="Simpan sebagai template"
            description="Pengaturan form ini disimpan agar bisa dipakai lagi kapan saja."
            submitLabel="Simpan template"
            onSubmit={save}
            onClose={() => setOpen(false)}
          />
        ) :
        null}
    </div>
  )
}
