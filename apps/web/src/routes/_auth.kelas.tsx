import { createFileRoute } from "@tanstack/react-router"
import type { ClassEntity } from "@teacher-exam/shared"
import { isCompleteClassTemplate } from "@teacher-exam/shared"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  EmptyState,
  LoadingSpinner,
  PageHeader
} from "@teacher-exam/ui"
import { Plus, Trash2, Users } from "lucide-react"
import { useState } from "react"
import { ClassTemplateFields, useClassTemplateForm } from "../components/kelas/class-template-fields.js"
import { useToastAction } from "../hooks/use-action.js"
import { useApiData } from "../hooks/use-api-data.js"
import { api } from "../lib/api.js"
import { classTemplateForm } from "../lib/class-template.js"

export const Route = createFileRoute("/_auth/kelas")({
  component: KelasPage
})

function KelasPage() {
  const { data, error, loading, reload, update } = useApiData(() => api.classes.list())
  const classes: ReadonlyArray<ClassEntity> = data ?? []
  const createForm = useClassTemplateForm()
  const editForm = useClassTemplateForm()
  const save = useToastAction<"save">()
  const remove = useToastAction()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pendingDeleteClass, setPendingDeleteClass] = useState<ClassEntity | null>(null)

  function validated(form: ReturnType<typeof useClassTemplateForm>) {
    const payload = form.validate()
    if (payload === null) save.fail("Lengkapi template kelas")
    return payload
  }

  async function handleCreateClass(event: React.FormEvent) {
    event.preventDefault()
    const payload = validated(createForm)
    if (payload === null) return
    await save.run(() => api.classes.create(payload), {
      success: "Kelas ditambahkan",
      error: "Gagal menambah kelas",
      onSuccess: (created) => {
        update((prev) => [created, ...prev])
        createForm.reset()
      }
    })
  }

  function selectClass(cls: ClassEntity) {
    setSelectedId(cls.id)
    editForm.reset(classTemplateForm(cls))
  }

  async function handleSaveTemplate(id: string) {
    const payload = validated(editForm)
    if (payload === null) return
    await save.run(() => api.classes.update(id, payload), {
      key: "save",
      success: "Template kelas disimpan",
      error: "Gagal menyimpan template",
      onSuccess: (updated) => {
        update((prev) => prev.map((cls) => cls.id === updated.id ? updated : cls))
        editForm.reset(classTemplateForm(updated))
      }
    })
  }

  async function confirmDeleteClass() {
    if (!pendingDeleteClass) return
    const { id } = pendingDeleteClass
    await remove.run(() => api.classes.remove(id), {
      success: "Kelas dihapus",
      error: "Gagal menghapus kelas",
      onSuccess: () => {
        update((prev) => prev.filter((c) => c.id !== id))
        setSelectedId((current) => (current === id ? null : current))
        setPendingDeleteClass(null)
      }
    })
  }

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <LoadingSpinner />
      </div>
    )
  }

  if (error) {
    return (
      <div className="py-20 text-center space-y-3">
        <p className="text-body text-danger-700">{error}</p>
        <Button variant="secondary" size="sm" onClick={() => void reload()}>
          Coba lagi
        </Button>
      </div>
    )
  }

  const selected = classes.find((c) => c.id === selectedId) ?? null
  const selectedIncomplete = selected !== null && !isCompleteClassTemplate(selected)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kelas"
        subtitle="Template Kelas = header sekolah (nama SDN, tahun, semester, petunjuk). Beda dari menu Template = preset Generate."
      />

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6">
        <div className="space-y-4">
          <form
            onSubmit={handleCreateClass}
            className="rounded-lg border border-border-default bg-bg-surface p-4 space-y-3"
            noValidate
          >
            <ClassTemplateFields form={createForm} mode="create" />
            <Button type="submit" size="sm" className="w-full">
              <Plus size={14} />
              Tambah kelas
            </Button>
          </form>

          {classes.length === 0 ?
            (
              <EmptyState
                icon={<Users size={28} />}
                title="Belum ada kelas"
                description="Buat template kelas pertama untuk mengisi Detail Lembar Ujian lebih cepat."
              />
            ) :
            (
              <ul className="space-y-2">
                {classes.map((cls) => (
                  <li key={cls.id}>
                    <div
                      className={`rounded-lg border p-3 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        selectedId === cls.id
                          ? "border-primary-600 bg-primary-50"
                          : "border-border-default bg-bg-surface hover:border-kertas-300"
                      }`}
                      onClick={() => selectClass(cls)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          selectClass(cls)
                        }
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-text-primary truncate">{cls.name}</p>
                        <p className="text-body-sm text-text-tertiary">
                          {cls.schoolName ?? (cls.grade ? `Kelas ${cls.grade}` : "Belum ada template")}
                          {cls.semester === "ganjil" ?
                            " · Ganjil" :
                            cls.semester === "genap" ?
                            " · Genap" :
                            ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Hapus kelas ${cls.name}`}
                        className="text-text-tertiary hover:text-danger-600 p-1"
                        onClick={(e) => {
                          e.stopPropagation()
                          setPendingDeleteClass(cls)
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
        </div>

        <div className="space-y-4">
          {!selected ?
            (
              <EmptyState
                icon={<Users size={28} />}
                title="Pilih kelas"
                description="Pilih kelas di samping untuk mengedit template lembar ujian."
              />
            ) :
            (
              <div className="space-y-5">
                <div className="rounded-lg border border-border-default bg-bg-surface p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="font-semibold text-text-primary">Template Kelas</h2>
                      <p className="text-body-sm text-text-tertiary">
                        Header sekolah untuk Detail Lembar Ujian — bukan preset Generate di menu Template.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => void handleSaveTemplate(selected.id)}
                      disabled={save.pendingKey === "save"}
                    >
                      {save.pendingKey === "save" ? "Menyimpan..." : "Simpan template"}
                    </Button>
                  </div>
                  {selectedIncomplete ?
                    (
                      <div
                        className="rounded-sm border border-warning-border bg-warning-bg px-3 py-2"
                        role="status"
                      >
                        <p className="text-body-sm text-warning-fg font-medium">
                          Lengkapi template sebelum dipakai di Review
                        </p>
                      </div>
                    ) :
                    null}
                  <ClassTemplateFields form={editForm} mode="edit" />
                </div>

                <EmptyState
                  icon={<Users size={28} />}
                  title="Segera hadir"
                  description="Pengelolaan daftar siswa untuk kelas ini sedang dalam pengembangan."
                />
              </div>
            )}
        </div>
      </div>

      <AlertDialog
        open={pendingDeleteClass !== null}
        onOpenChange={(open) => !open && setPendingDeleteClass(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus kelas?</AlertDialogTitle>
            <AlertDialogDescription>
              Kelas "{pendingDeleteClass?.name}" akan dihapus permanen.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.pending}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void confirmDeleteClass()
              }}
              disabled={remove.pending}
              className="bg-danger-600 text-white hover:bg-danger-700"
            >
              {remove.pending ? "Menghapus…" : "Ya, hapus"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
