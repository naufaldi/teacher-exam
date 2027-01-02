import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import type { ExamTemplate } from "@teacher-exam/shared"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  LoadingSpinner,
  PageHeader,
  useToast
} from "@teacher-exam/ui"
import { Either, Match } from "effect"
import { BookmarkPlus } from "lucide-react"
import { useState } from "react"
import { TemplateCard } from "../components/templates/template-card.js"
import { TemplateNameDialog } from "../components/templates/template-name-dialog.js"
import { fixedError, useToastAction } from "../hooks/use-action.js"
import { useApiData } from "../hooks/use-api-data.js"
import { api } from "../lib/api.js"

export const Route = createFileRoute("/_auth/templates")({
  component: TemplatesPage
})

type DialogState =
  | { readonly _tag: "Closed" }
  | { readonly _tag: "Rename"; readonly template: ExamTemplate }
  | { readonly _tag: "Delete"; readonly template: ExamTemplate }

const CLOSED: DialogState = { _tag: "Closed" }

function TemplatesPage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const { data: templates, error, reload, update } = useApiData(() => api.templates.list())
  const { pending, run } = useToastAction()
  const [dialog, setDialog] = useState<DialogState>(CLOSED)
  const closeDialog = () => setDialog(CLOSED)

  async function rename(id: string, name: string): Promise<boolean> {
    const result = await api.templates.update(id, { name })
    if (Either.isLeft(result)) return false
    update((list) => list.map((item) => item.id === id ? result.right : item))
    toast({ variant: "success", title: "Nama template diperbarui" })
    return true
  }

  const remove = (template: ExamTemplate) =>
    run(() => api.templates.remove(template.id), {
      success: "Template dihapus",
      error: fixedError("Template gagal dihapus. Coba lagi."),
      onSuccess: () => {
        update((list) => list.filter((item) => item.id !== template.id))
        closeDialog()
      }
    })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Template Generate"
        subtitle="Pengaturan Generate yang Anda simpan. Header sekolah diatur di menu Kelas."
      />
      {error !== null ?
        (
          <div className="flex flex-col items-center gap-4 py-16 text-center">
            <p role="alert" className="text-body text-danger-fg">Daftar template gagal dimuat.</p>
            <Button variant="secondary" onClick={() => void reload(true)}>Coba lagi</Button>
          </div>
        ) :
        templates === null ?
        <LoadingSpinner className="min-h-[40vh]" message="Memuat template..." /> :
        templates.length === 0 ?
        (
          <EmptyState
            icon={<BookmarkPlus size={24} className="text-text-tertiary" />}
            title="Belum ada template"
            description="Isi pengaturan di halaman Generate, lalu pilih “Simpan sebagai template” di bagian bawah form."
            action={
              <Button asChild>
                <Link to="/generate">Buka Generate</Link>
              </Button>
            }
          />
        ) :
        (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {templates.map((template) => (
              <TemplateCard
                key={template.id}
                template={template}
                onApply={() => void navigate({ to: "/generate", search: { template: template.id } })}
                onRename={() => setDialog({ _tag: "Rename", template })}
                onDelete={() => setDialog({ _tag: "Delete", template })}
              />
            ))}
          </ul>
        )}
      {Match.value(dialog).pipe(
        Match.tag("Closed", () => null),
        Match.tag("Rename", ({ template }) => (
          <TemplateNameDialog
            title="Ganti nama template"
            description="Isi pengaturan template tidak berubah."
            submitLabel="Simpan nama"
            initialName={template.name}
            onSubmit={(name) => rename(template.id, name)}
            onClose={closeDialog}
          />
        )),
        Match.tag("Delete", ({ template }) => (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open && !pending) closeDialog()
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Hapus template ini?</DialogTitle>
                <DialogDescription>
                  “{template.name}” akan dihapus permanen. Lembar yang sudah dibuat dengan template ini tetap ada.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="secondary" disabled={pending} onClick={closeDialog}>Batal</Button>
                <Button variant="danger" disabled={pending} onClick={() => void remove(template)}>
                  {pending ? "Menghapus..." : "Ya, hapus"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )),
        Match.exhaustive
      )}
    </div>
  )
}
