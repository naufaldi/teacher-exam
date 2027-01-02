import type { AdminClass } from "@teacher-exam/shared"
import { Badge, Button, Input, Label } from "@teacher-exam/ui"
import { useId, useState } from "react"
import { useAction } from "../../hooks/use-action"
import { api } from "../../lib/api"
import { AdminDialog, AdminError } from "./admin-dialog"
import { AdminFormDialog, textOrNull } from "./admin-form-dialog"
import { ConfirmDeleteDialog } from "./confirm-delete-dialog"

type Student = AdminClass["students"][number]

export function RosterDialog(
  { klass, onChanged, onClose }: {
    readonly klass: AdminClass | null
    readonly onClose: () => void
    readonly onChanged: () => void
  }
) {
  const [editing, setEditing] = useState<Student | null>(null)
  const [removing, setRemoving] = useState<Student | null>(null)
  const version = klass?.updatedAt ?? ""
  const classId = klass?.id ?? ""

  return (
    <>
      <AdminDialog
        open={klass !== null}
        onClose={onClose}
        title={`Siswa ${klass?.name ?? ""}`}
        description={`Milik ${
          klass?.ownerEmail ?? ""
        }. Siswa yang sudah punya jawaban tidak bisa dihapus agar nilainya tetap utuh.`}
        className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
      >
        {klass === null || klass.students.length === 0 ?
          <p className="py-4 text-body-sm text-text-tertiary">Belum ada siswa di kelas ini.</p> :
          (
            <ul className="mt-2 flex flex-col divide-y divide-border-default">
              {klass.students.map((student) => (
                <li key={student.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2">
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="break-words font-medium text-text-primary">{student.name}</div>
                    <div className="text-body-sm text-text-tertiary">{student.identifier ?? "Tanpa NIS"}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    {student.hasSubmissions ? <Badge variant="secondary">Ada jawaban</Badge> : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Ubah ${student.name}`}
                      onClick={() =>
                        setEditing(student)}
                    >
                      Ubah
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger-fg"
                      aria-label={`Hapus ${student.name}`}
                      disabled={student.hasSubmissions}
                      onClick={() =>
                        setRemoving(student)}
                    >
                      Hapus
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        {klass === null ? null : <AddStudentForm classId={classId} version={version} onDone={onChanged} />}
      </AdminDialog>
      <AdminFormDialog
        target={editing}
        onClose={() => setEditing(null)}
        title="Ubah data siswa"
        fields={[
          { name: "name", label: "Nama siswa", required: true },
          { name: "identifier", label: "NIS (opsional)" }
        ]}
        onSubmit={(student, values) =>
          api.admin.updateStudent(classId, student.id, {
            expectedUpdatedAt: version,
            name: values.name.trim(),
            identifier: textOrNull(values.identifier)
          })}
        onDone={onChanged}
      />
      <ConfirmDeleteDialog
        target={removing}
        onClose={() => setRemoving(null)}
        title="Hapus siswa"
        consequence="Siswa dikeluarkan dari daftar kelas. Tindakan ini tercatat di audit."
        expected={(student) => student.name}
        expectedLabel="nama siswa"
        onConfirm={(student, typed) =>
          api.admin.removeStudent(classId, student.id, { expectedUpdatedAt: version, confirm: typed })}
        onDone={onChanged}
      />
    </>
  )
}

function AddStudentForm(
  { classId, onDone, version }: { readonly classId: string; readonly version: string; readonly onDone: () => void }
) {
  const baseId = useId()
  const [name, setName] = useState("")
  const [identifier, setIdentifier] = useState("")
  const { error, pending: busy, run } = useAction()

  const submit = () =>
    run(
      () =>
        api.admin.addStudent(classId, {
          expectedUpdatedAt: version,
          name: name.trim(),
          identifier: textOrNull(identifier)
        }),
      () => {
        setName("")
        setIdentifier("")
        onDone()
      }
    )

  return (
    <form
      className="mt-4 flex flex-col gap-3 border-t border-border-default pt-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim() !== "" && !busy) void submit()
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${baseId}-name`}>Nama siswa baru</Label>
          <Input
            id={`${baseId}-name`}
            value={name}
            className="text-base sm:text-sm"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${baseId}-nis`}>NIS (opsional)</Label>
          <Input
            id={`${baseId}-nis`}
            value={identifier}
            className="text-base sm:text-sm"
            onChange={(event) => setIdentifier(event.target.value)}
          />
        </div>
      </div>
      <AdminError error={error} />
      <Button type="submit" variant="secondary" className="self-end" disabled={name.trim() === "" || busy}>
        {busy ? "Menambah…" : "Tambah siswa"}
      </Button>
    </form>
  )
}
