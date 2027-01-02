import type { ClassEntity, CreateClassInput, ExamType, Semester, UpdateExamInput } from "@teacher-exam/shared"
import { isCompleteClassTemplate } from "@teacher-exam/shared"
import {
  Button,
  DatePicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  useToast
} from "@teacher-exam/ui"
import { Either } from "effect"
import { type ReactNode, useState } from "react"
import { useApiData } from "../../hooks/use-api-data.js"
import { api } from "../../lib/api.js"
import {
  buildTemplateFromSheet,
  EXAM_TYPE_OPTIONS,
  SEMESTER_OPTIONS,
  sheetFieldsFromTemplate
} from "../../lib/class-template.js"
import { type ExamDraftMetadata, examDraftStore, useExamDraft } from "../../lib/exam-draft-store.js"
import { ACADEMIC_YEARS } from "../../lib/review-config.js"
import { useReviewAction, useReviewRequest } from "./use-review-action.js"

const YEAR_OPTIONS = ACADEMIC_YEARS.map((year) => ({ value: year, label: year }))

function Field({ children, id, label }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function OptionSelect<T extends string>({ id, onChange, options, placeholder, value }: {
  id: string
  value: T | ""
  options: ReadonlyArray<{ value: T; label: string }>
  placeholder?: string
  onChange: (value: T) => void
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger id={id}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

/** Sheet metadata form with class template selection and saving. */
export function ReviewSheetDetails({ examId }: { examId: string }) {
  const { metadata } = useExamDraft()
  const { toast } = useToast()
  const request = useReviewRequest()
  const applying = useReviewAction()
  const saving = useReviewAction()
  const [templates, setTemplates] = useState<ReadonlyArray<ClassEntity>>([])
  const [selectedId, setSelectedId] = useState("manual")
  const [newName, setNewName] = useState<string | null>(null)

  useApiData(() => api.classes.list(), { onLoad: (list) => setTemplates(list) })

  const persist = (patch: Partial<UpdateExamInput>) =>
    void request(api.exams.patch(examId, patch), { failure: "Gagal menyimpan metadata" })
  const commit = (patch: Partial<ExamDraftMetadata> & Partial<UpdateExamInput>) => {
    examDraftStore.setMetadata(patch)
    persist(patch)
  }

  const apply = (id: string) => {
    setSelectedId(id)
    const cls = templates.find((item) => item.id === id)
    if (!cls) return
    const patch = sheetFieldsFromTemplate(cls)
    if (Object.keys(patch).length === 0) return
    examDraftStore.setMetadata(patch)
    void applying.run(api.exams.patch(examId, patch), {
      success: "Template kelas diterapkan",
      failure: "Gagal menerapkan template"
    })
  }

  const payloadFor = (name: string): CreateClassInput | null => {
    const payload = buildTemplateFromSheet(name, metadata)
    if (Either.isRight(payload)) return payload.right
    toast({
      variant: "error",
      title: "Lengkapi template kelas",
      description: "Lengkapi nama sekolah, tahun pelajaran, dan jenis ujian sebelum menyimpan template."
    })
    return null
  }

  const save = () => {
    if (selectedId === "manual") {
      const name = metadata.schoolName || "Template lembar ujian"
      if (payloadFor(name)) setNewName(name)
      return
    }
    const selected = templates.find((cls) => cls.id === selectedId)
    const payload = selected && payloadFor(selected.name)
    if (!selected || !payload) return
    void saving.run(api.classes.update(selected.id, payload), {
      success: "Template kelas diperbarui",
      failure: "Gagal memperbarui template",
      onDone: (updated) => setTemplates((prev) => prev.map((cls) => (cls.id === updated.id ? updated : cls)))
    })
  }

  const create = () => {
    const name = newName?.trim() ?? ""
    const payload = name === "" ? null : payloadFor(name)
    if (!payload) return
    void saving.run(api.classes.create(payload), {
      success: "Template kelas disimpan",
      failure: "Gagal menyimpan template",
      onDone: (added) => {
        setTemplates((prev) => [added, ...prev])
        setSelectedId(added.id)
        setNewName(null)
      }
    })
  }

  const textField = (field: "schoolName" | "instructions") => ({
    value: metadata[field],
    onChange: (e: { target: { value: string } }) => examDraftStore.setMetadata({ [field]: e.target.value }),
    onBlur: (e: { target: { value: string } }) => persist({ [field]: e.target.value })
  })

  return (
    <div className="mt-8 space-y-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h3 className="text-h3 font-semibold text-text-primary">Detail Lembar Ujian</h3>
          <p className="text-body-sm text-text-tertiary mt-1">
            Pilih template kelas atau isi manual untuk lembar ini.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[minmax(220px,320px)_auto] gap-3 md:min-w-[460px]">
          <Field id="class-template" label="Template Kelas">
            <p className="text-caption text-text-tertiary">
              Header sekolah dari /kelas (snapshot ke lembar ini). Beda dari Template Generate di menu Template.
            </p>
            <Select value={selectedId} onValueChange={apply} disabled={applying.busy}>
              <SelectTrigger id="class-template">
                <SelectValue placeholder="Pilih template kelas" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">Tanpa template</SelectItem>
                {templates.filter((cls) => isCompleteClassTemplate(cls)).map((cls) => (
                  <SelectItem key={cls.id} value={cls.id}>
                    {cls.name}
                    {cls.schoolName ? ` · ${cls.schoolName}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Button variant="secondary" className="self-end" onClick={save} disabled={saving.busy}>
            {saving.busy ? "Menyimpan..." : "Simpan sebagai template"}
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Field id="sekolah" label="Nama Sekolah">
          <Input id="sekolah" {...textField("schoolName")} placeholder="SD Negeri ..." />
        </Field>
        <Field id="tahun" label="Tahun Pelajaran">
          <OptionSelect
            id="tahun"
            value={metadata.academicYear}
            options={YEAR_OPTIONS}
            placeholder="Pilih tahun pelajaran"
            onChange={(academicYear) => commit({ academicYear })}
          />
        </Field>
        <Field id="semester" label="Semester">
          <OptionSelect<Semester>
            id="semester"
            value={metadata.semester}
            options={SEMESTER_OPTIONS}
            placeholder="Pilih semester"
            onChange={(semester) => commit({ semester })}
          />
        </Field>
        <Field id="jenis" label="Jenis Ujian">
          <OptionSelect<ExamType>
            id="jenis"
            value={metadata.examType}
            options={EXAM_TYPE_OPTIONS}
            onChange={(examType) => commit({ examType })}
          />
        </Field>
        <Field id="tanggal" label="Tanggal Ujian">
          <DatePicker
            id="tanggal"
            value={metadata.examDate}
            onChange={(examDate) => examDraftStore.setMetadata({ examDate })}
            onCommit={(examDate) => persist({ examDate })}
            placeholder="Pilih tanggal ujian"
          />
        </Field>
        <Field id="durasi" label="Durasi (menit)">
          <Input
            id="durasi"
            value={String(metadata.durationMinutes)}
            onChange={(e) => {
              const n = e.target.value === "" ? 0 : parseInt(e.target.value, 10)
              if (!Number.isNaN(n)) examDraftStore.setMetadata({ durationMinutes: n })
            }}
            onBlur={(e) => {
              const durationMinutes = parseInt(e.target.value, 10)
              if (!Number.isNaN(durationMinutes)) persist({ durationMinutes })
            }}
            placeholder="60"
          />
        </Field>
      </div>
      <Field id="petunjuk" label="Petunjuk Pengerjaan">
        <Textarea id="petunjuk" {...textField("instructions")} rows={4} />
      </Field>

      <Dialog open={newName !== null} onOpenChange={() => setNewName(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Simpan sebagai template</DialogTitle>
            <DialogDescription>
              Simpan nama kelas, sekolah, jenis ujian, dan tahun ajaran untuk Detail Lembar Ujian.
            </DialogDescription>
          </DialogHeader>
          <Field id="new-template-name" label="Nama template">
            <Input
              id="new-template-name"
              value={newName ?? ""}
              onChange={(e) => setNewName(e.target.value)}
              autoFocus
            />
          </Field>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNewName(null)} disabled={saving.busy}>Batal</Button>
            <Button onClick={create} disabled={saving.busy || (newName ?? "").trim() === ""}>
              {saving.busy ? "Menyimpan..." : "Simpan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
