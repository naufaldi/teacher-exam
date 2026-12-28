import { createFileRoute } from "@tanstack/react-router"
import type { ClassEntity, CreateClassInput, Semester } from "@teacher-exam/shared"
import { CreateClassInputSchema, isCompleteClassTemplate } from "@teacher-exam/shared"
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
  Input,
  Label,
  LoadingSpinner,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  useToast
} from "@teacher-exam/ui"
import { Either, Schema } from "effect"
import { Plus, Trash2, Users } from "lucide-react"
import { useEffect, useState } from "react"
import { api, unwrapApiEither } from "../lib/api.js"

export const Route = createFileRoute("/_auth/kelas")({
  component: KelasPage
})

type ClassTemplateForm = {
  name: string
  schoolName: string
  academicYear: string
  semester: Semester | ""
  defaultExamType: CreateClassInput["defaultExamType"]
  defaultExamDate: string
  defaultDurationMinutes: string
  defaultInstructions: string
}

const SEMESTER_OPTIONS: ReadonlyArray<{ value: Semester; label: string }> = [
  { value: "ganjil", label: "Ganjil" },
  { value: "genap", label: "Genap" }
]

type TemplateFieldErrors = {
  name?: string
  schoolName?: string
  academicYear?: string
  defaultExamType?: string
}

const EXAM_TYPE_OPTIONS: ReadonlyArray<{
  value: ClassTemplateForm["defaultExamType"]
  label: string
}> = [
  { value: "latihan", label: "Latihan Soal" },
  { value: "formatif", label: "Ulangan Harian" },
  { value: "sts", label: "UTS · Sumatif Tengah Semester" },
  { value: "sas", label: "UAS · Sumatif Akhir Semester" },
  { value: "tka", label: "TKA" }
]

function makeEmptyForm(): ClassTemplateForm {
  return {
    name: "",
    schoolName: "",
    academicYear: "",
    semester: "",
    defaultExamType: "formatif",
    defaultExamDate: "",
    defaultDurationMinutes: "",
    defaultInstructions: ""
  }
}

function formFromClass(cls: ClassEntity): ClassTemplateForm {
  return {
    name: cls.name,
    schoolName: cls.schoolName ?? "",
    academicYear: cls.academicYear ?? "",
    semester: cls.semester ?? "",
    defaultExamType: cls.defaultExamType ?? "formatif",
    defaultExamDate: cls.defaultExamDate ?? "",
    defaultDurationMinutes: cls.defaultDurationMinutes !== null
      ? String(cls.defaultDurationMinutes)
      : "",
    defaultInstructions: cls.defaultInstructions ?? ""
  }
}

function buildClassPayload(form: ClassTemplateForm): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: form.name,
    schoolName: form.schoolName,
    academicYear: form.academicYear,
    defaultExamType: form.defaultExamType
  }
  if (form.semester === "ganjil" || form.semester === "genap") {
    payload["semester"] = form.semester
  }
  const examDate = form.defaultExamDate.trim()
  if (examDate.length > 0) {
    payload["defaultExamDate"] = examDate
  }
  const durationRaw = form.defaultDurationMinutes.trim()
  if (durationRaw.length > 0) {
    const duration = Number(durationRaw)
    if (Number.isInteger(duration)) {
      payload["defaultDurationMinutes"] = duration
    }
  }
  const instructions = form.defaultInstructions.trim()
  if (instructions.length > 0) {
    payload["defaultInstructions"] = instructions
  }
  return payload
}

function parseErrorMessage(error: unknown, fallback: string): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string" &&
    (error as { message: string }).message.length > 0
  ) {
    return (error as { message: string }).message
  }
  return fallback
}

function firstIssueMessage(error: unknown, fallback: string): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "issue" in error &&
    typeof (error as { issue: unknown }).issue === "object" &&
    (error as { issue: unknown }).issue !== null
  ) {
    const issue = (error as { issue: { message?: unknown } }).issue
    if (typeof issue.message === "string" && issue.message.length > 0) {
      return issue.message
    }
  }
  return parseErrorMessage(error, fallback)
}

function validateTemplateForm(
  form: ClassTemplateForm
): Either.Either<CreateClassInput, TemplateFieldErrors> {
  const payload = buildClassPayload(form)
  const decoded = Schema.decodeUnknownEither(CreateClassInputSchema)(payload)
  if (Either.isRight(decoded)) {
    return Either.right(decoded.right)
  }

  const errors: TemplateFieldErrors = {}
  const nameResult = Schema.decodeUnknownEither(CreateClassInputSchema.fields.name)(form.name)
  if (Either.isLeft(nameResult)) {
    errors.name = firstIssueMessage(nameResult.left, "Wajib diisi")
  }
  const schoolResult = Schema.decodeUnknownEither(CreateClassInputSchema.fields.schoolName)(
    form.schoolName
  )
  if (Either.isLeft(schoolResult)) {
    errors.schoolName = firstIssueMessage(schoolResult.left, "Wajib diisi")
  }
  const yearResult = Schema.decodeUnknownEither(CreateClassInputSchema.fields.academicYear)(
    form.academicYear
  )
  if (Either.isLeft(yearResult)) {
    errors.academicYear = firstIssueMessage(
      yearResult.left,
      "Tahun pelajaran harus berformat YYYY/YYYY"
    )
  }
  const examTypeResult = Schema.decodeUnknownEither(CreateClassInputSchema.fields.defaultExamType)(
    form.defaultExamType
  )
  if (Either.isLeft(examTypeResult)) {
    errors.defaultExamType = firstIssueMessage(examTypeResult.left, "Wajib diisi")
  }
  if (
    errors.name === undefined &&
    errors.schoolName === undefined &&
    errors.academicYear === undefined &&
    errors.defaultExamType === undefined
  ) {
    errors.name = "Wajib diisi"
  }
  return Either.left(errors)
}

function TemplateTextField({
  autoComplete,
  error,
  errorId,
  id,
  label,
  onChange,
  placeholder,
  value
}: {
  autoComplete?: string | undefined
  error?: string | undefined
  errorId?: string | undefined
  id: string
  label: string
  onChange: (value: string) => void
  placeholder?: string | undefined
  value: string
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...(autoComplete === undefined ? {} : { autoComplete })}
        {...(placeholder === undefined ? {} : { placeholder })}
        {...(errorId === undefined ? {} : {
          "aria-invalid": error !== undefined,
          "aria-describedby": error !== undefined ? errorId : undefined
        })}
      />
      {error === undefined || errorId === undefined ?
        null :
        (
          <p id={errorId} className="text-caption text-danger-600" role="alert">
            {error}
          </p>
        )}
    </div>
  )
}

function TemplateSemesterSelect({
  id,
  label,
  onChange,
  value
}: {
  id: string
  label: string
  onChange: (value: Semester) => void
  value: Semester | ""
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value}
        onValueChange={(next) => onChange(next as Semester)}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder="Pilih semester" />
        </SelectTrigger>
        <SelectContent>
          {SEMESTER_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function TemplateExamTypeSelect({
  error,
  id,
  label,
  onChange,
  value
}: {
  error: string | undefined
  id: string
  label: string
  onChange: (value: ClassTemplateForm["defaultExamType"]) => void
  value: ClassTemplateForm["defaultExamType"]
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value}
        onValueChange={(next) => onChange(next as ClassTemplateForm["defaultExamType"])}
      >
        <SelectTrigger id={id} aria-invalid={error !== undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EXAM_TYPE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error === undefined ? null : <p className="text-caption text-danger-600" role="alert">{error}</p>}
    </div>
  )
}

function TemplateDurationField({
  id,
  label,
  onChange,
  value
}: {
  id: string
  label: string
  onChange: (value: string) => void
  value: string
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="60"
      />
    </div>
  )
}

function TemplateExamDateField({
  id,
  label,
  onChange,
  value
}: {
  id: string
  label: string
  onChange: (value: string) => void
  value: string
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

function TemplateInstructionsField({
  className = "space-y-1.5",
  id,
  label,
  onChange,
  value
}: {
  className?: string
  id: string
  label: string
  onChange: (value: string) => void
  value: string
}) {
  return (
    <div className={className}>
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Kerjakan dengan teliti."
        rows={3}
      />
    </div>
  )
}

function KelasPage() {
  return <KelasPageImpl />
}

function KelasPageImpl() {
  const { toast } = useToast()
  const [classes, setClasses] = useState<ReadonlyArray<ClassEntity>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [createForm, setCreateForm] = useState<ClassTemplateForm>(() => makeEmptyForm())
  const [createErrors, setCreateErrors] = useState<TemplateFieldErrors>({})

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<ClassTemplateForm>(() => makeEmptyForm())
  const [editErrors, setEditErrors] = useState<TemplateFieldErrors>({})
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [pendingDeleteClass, setPendingDeleteClass] = useState<ClassEntity | null>(null)
  const [deletingClass, setDeletingClass] = useState(false)
  const updateCreate = (patch: Partial<ClassTemplateForm>) => setCreateForm((prev) => ({ ...prev, ...patch }))
  const updateEdit = (patch: Partial<ClassTemplateForm>) => setEditForm((prev) => ({ ...prev, ...patch }))

  useEffect(() => {
    void loadClasses()
  }, [])

  async function loadClasses() {
    try {
      const list = unwrapApiEither(await api.classes.list())
      setClasses(list as ReadonlyArray<ClassEntity>)
      setError(null)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Gagal memuat kelas")
    } finally {
      setLoading(false)
    }
  }

  async function handleCreateClass(event: React.FormEvent) {
    event.preventDefault()
    const validated = validateTemplateForm(createForm)
    if (Either.isLeft(validated)) {
      setCreateErrors(validated.left)
      toast({ variant: "error", title: "Lengkapi template kelas" })
      return
    }
    setCreateErrors({})
    try {
      const created = unwrapApiEither(await api.classes.create(validated.right))
      setClasses((prev) => [created, ...prev])
      setCreateForm(makeEmptyForm())
      toast({ variant: "success", title: "Kelas ditambahkan" })
    } catch (err: unknown) {
      toast({ variant: "error", title: err instanceof Error ? err.message : "Gagal menambah kelas" })
    }
  }

  function selectClass(cls: ClassEntity) {
    setSelectedId(cls.id)
    setEditForm(formFromClass(cls))
    setEditErrors({})
  }

  async function handleSaveTemplate() {
    if (!selectedId) return
    const validated = validateTemplateForm(editForm)
    if (Either.isLeft(validated)) {
      setEditErrors(validated.left)
      toast({ variant: "error", title: "Lengkapi template kelas" })
      return
    }
    setEditErrors({})
    setSavingTemplate(true)
    try {
      const updated = unwrapApiEither(await api.classes.update(selectedId, validated.right))
      setClasses((prev) => prev.map((cls) => cls.id === updated.id ? updated : cls))
      setEditForm(formFromClass(updated))
      toast({ variant: "success", title: "Template kelas disimpan" })
    } catch (err: unknown) {
      toast({ variant: "error", title: err instanceof Error ? err.message : "Gagal menyimpan template" })
    } finally {
      setSavingTemplate(false)
    }
  }

  async function confirmDeleteClass() {
    if (!pendingDeleteClass) return
    setDeletingClass(true)
    try {
      unwrapApiEither(await api.classes.remove(pendingDeleteClass.id))
      setClasses((prev) => prev.filter((c) => c.id !== pendingDeleteClass.id))
      if (selectedId === pendingDeleteClass.id) {
        setSelectedId(null)
        setEditForm(makeEmptyForm())
        setEditErrors({})
      }
      setPendingDeleteClass(null)
      toast({ variant: "success", title: "Kelas dihapus" })
    } catch (err: unknown) {
      toast({ variant: "error", title: err instanceof Error ? err.message : "Gagal menghapus kelas" })
    } finally {
      setDeletingClass(false)
    }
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
        <Button variant="secondary" size="sm" onClick={() => void loadClasses()}>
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
        subtitle="Template Kelas = header sekolah (nama SDN, tahun, semester, petunjuk). Beda dari menu Template = preset Generate (Coming Soon)."
      />

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6">
        <div className="space-y-4">
          <form
            onSubmit={handleCreateClass}
            className="rounded-lg border border-border-default bg-bg-surface p-4 space-y-3"
            noValidate
          >
            <TemplateTextField
              id="class-name"
              label="Nama kelas"
              value={createForm.name}
              onChange={(value) => updateCreate({ name: value })}
              placeholder="mis. Kelas 5A"
              autoComplete="off"
              error={createErrors.name}
              errorId="class-name-error"
            />
            <TemplateTextField
              id="class-school"
              label="Nama Sekolah"
              value={createForm.schoolName}
              onChange={(value) => updateCreate({ schoolName: value })}
              placeholder="SD Negeri ..."
              error={createErrors.schoolName}
              errorId="class-school-error"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <TemplateTextField
                id="class-year"
                label="Tahun Pelajaran"
                value={createForm.academicYear}
                onChange={(value) => updateCreate({ academicYear: value })}
                placeholder="2025/2026"
                error={createErrors.academicYear}
                errorId="class-year-error"
              />
              <TemplateSemesterSelect
                id="class-semester"
                label="Semester"
                value={createForm.semester}
                onChange={(value) => updateCreate({ semester: value })}
              />
            </div>
            <TemplateExamTypeSelect
              id="class-exam-type"
              label="Jenis Ujian"
              value={createForm.defaultExamType}
              onChange={(value) => updateCreate({ defaultExamType: value })}
              error={createErrors.defaultExamType}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <TemplateDurationField
                id="class-duration"
                label="Durasi default (menit)"
                value={createForm.defaultDurationMinutes}
                onChange={(value) => updateCreate({ defaultDurationMinutes: value })}
              />
              <TemplateExamDateField
                id="class-exam-date"
                label="Tanggal ujian default"
                value={createForm.defaultExamDate}
                onChange={(value) => updateCreate({ defaultExamDate: value })}
              />
            </div>
            <TemplateInstructionsField
              id="class-instructions"
              label="Petunjuk default"
              value={createForm.defaultInstructions}
              onChange={(value) => updateCreate({ defaultInstructions: value })}
            />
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
                      onClick={() => void handleSaveTemplate()}
                      disabled={savingTemplate}
                    >
                      {savingTemplate ? "Menyimpan..." : "Simpan template"}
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
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <TemplateTextField
                      id="edit-class-name"
                      label="Nama kelas template"
                      value={editForm.name}
                      onChange={(value) => updateEdit({ name: value })}
                      error={editErrors.name}
                      errorId="edit-class-name-error"
                    />
                    <TemplateTextField
                      id="edit-school-name"
                      label="Nama sekolah template"
                      value={editForm.schoolName}
                      onChange={(value) => updateEdit({ schoolName: value })}
                      error={editErrors.schoolName}
                      errorId="edit-school-name-error"
                    />
                    <TemplateTextField
                      id="edit-academic-year"
                      label="Tahun pelajaran default"
                      value={editForm.academicYear}
                      onChange={(value) => updateEdit({ academicYear: value })}
                      placeholder="2025/2026"
                      error={editErrors.academicYear}
                      errorId="edit-academic-year-error"
                    />
                    <TemplateSemesterSelect
                      id="edit-semester"
                      label="Semester template"
                      value={editForm.semester}
                      onChange={(value) => updateEdit({ semester: value })}
                    />
                    <TemplateExamTypeSelect
                      id="edit-exam-type"
                      label="Jenis ujian template"
                      value={editForm.defaultExamType}
                      onChange={(value) => updateEdit({ defaultExamType: value })}
                      error={editErrors.defaultExamType}
                    />
                    <TemplateDurationField
                      id="edit-duration"
                      label="Durasi default template"
                      value={editForm.defaultDurationMinutes}
                      onChange={(value) => updateEdit({ defaultDurationMinutes: value })}
                    />
                    <TemplateExamDateField
                      id="edit-exam-date"
                      label="Tanggal ujian default"
                      value={editForm.defaultExamDate}
                      onChange={(value) => updateEdit({ defaultExamDate: value })}
                    />
                    <TemplateInstructionsField
                      className="space-y-1.5 md:col-span-2"
                      id="edit-instructions"
                      label="Petunjuk default template"
                      value={editForm.defaultInstructions}
                      onChange={(value) => updateEdit({ defaultInstructions: value })}
                    />
                  </div>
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
            <AlertDialogCancel disabled={deletingClass}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void confirmDeleteClass()
              }}
              disabled={deletingClass}
              className="bg-danger-600 text-white hover:bg-danger-700"
            >
              {deletingClass ? "Menghapus…" : "Ya, hapus"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
