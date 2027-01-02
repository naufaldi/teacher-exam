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
import { useEffect, useState } from "react"
import { TemplateCard } from "../components/templates/template-card.js"
import { TemplateNameDialog } from "../components/templates/template-name-dialog.js"
import { api } from "../lib/api.js"

export const Route = createFileRoute("/_auth/templates")({
  component: TemplatesPage
})

type ListState =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Failed" }
  | { readonly _tag: "Loaded"; readonly templates: ReadonlyArray<ExamTemplate> }

type DialogState =
  | { readonly _tag: "Closed" }
  | { readonly _tag: "Rename"; readonly template: ExamTemplate }
  | { readonly _tag: "Delete"; readonly template: ExamTemplate; readonly pending: boolean }

const CLOSED: DialogState = { _tag: "Closed" }

function TemplatesPage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const [list, setList] = useState<ListState>({ _tag: "Loading" })
  const [dialog, setDialog] = useState<DialogState>(CLOSED)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    void api.templates.list().then((result) => {
      if (cancelled) return
      setList(Either.isRight(result) ? { _tag: "Loaded", templates: result.right } : { _tag: "Failed" })
    })
    return () => {
      cancelled = true
    }
  }, [attempt])

  const closeDialog = () => setDialog(CLOSED)

  const changeList = (change: (templates: ReadonlyArray<ExamTemplate>) => ReadonlyArray<ExamTemplate>) =>
    setList((prev) => prev._tag === "Loaded" ? { _tag: "Loaded", templates: change(prev.templates) } : prev)

  async function rename(id: string, name: string): Promise<boolean> {
    const result = await api.templates.update(id, { name })
    if (Either.isLeft(result)) return false
    changeList((templates) => templates.map((item) => item.id === id ? result.right : item))
    toast({ variant: "success", title: "Nama template diperbarui" })
    return true
  }

  async function remove(template: ExamTemplate) {
    setDialog({ _tag: "Delete", template, pending: true })
    const result = await api.templates.remove(template.id)
    if (Either.isLeft(result)) {
      setDialog({ _tag: "Delete", template, pending: false })
      toast({ variant: "error", title: "Template gagal dihapus. Coba lagi." })
      return
    }
    changeList((templates) => templates.filter((item) => item.id !== template.id))
    closeDialog()
    toast({ variant: "success", title: "Template dihapus" })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Template Generate"
        subtitle="Pengaturan Generate yang Anda simpan. Header sekolah diatur di menu Kelas."
      />
      {Match.value(list).pipe(
        Match.tag("Loading", () => <LoadingSpinner className="min-h-[40vh]" message="Memuat template..." />),
        Match.tag("Failed", () => (
          <div className="flex flex-col items-center gap-4 py-16 text-center">
            <p role="alert" className="text-body text-danger-fg">Daftar template gagal dimuat.</p>
            <Button
              variant="secondary"
              onClick={() => {
                setList({ _tag: "Loading" })
                setAttempt((n) => n + 1)
              }}
            >
              Coba lagi
            </Button>
          </div>
        )),
        Match.tag("Loaded", ({ templates }) =>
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
                    onDelete={() => setDialog({ _tag: "Delete", template, pending: false })}
                  />
                ))}
              </ul>
            )),
        Match.exhaustive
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
        Match.tag("Delete", ({ pending, template }) => (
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
