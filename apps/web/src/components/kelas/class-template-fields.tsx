import type { CreateClassInput } from "@teacher-exam/shared"
import { Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@teacher-exam/ui"
import { Either } from "effect"
import { type ReactNode, useId, useState } from "react"
import {
  type ClassTemplateErrors,
  type ClassTemplateForm,
  EMPTY_CLASS_TEMPLATE,
  EXAM_TYPE_OPTIONS,
  SEMESTER_OPTIONS,
  validateClassTemplate
} from "../../lib/class-template.js"

type Field = keyof ClassTemplateForm

const LABELS: Record<"create" | "edit", Record<Field, string>> = {
  create: {
    name: "Nama kelas",
    schoolName: "Nama Sekolah",
    academicYear: "Tahun Pelajaran",
    semester: "Semester",
    defaultExamType: "Jenis Ujian",
    defaultDurationMinutes: "Durasi default (menit)",
    defaultExamDate: "Tanggal ujian default",
    defaultInstructions: "Petunjuk default"
  },
  edit: {
    name: "Nama kelas template",
    schoolName: "Nama sekolah template",
    academicYear: "Tahun pelajaran default",
    semester: "Semester template",
    defaultExamType: "Jenis ujian template",
    defaultDurationMinutes: "Durasi default template",
    defaultExamDate: "Tanggal ujian default",
    defaultInstructions: "Petunjuk default template"
  }
}

const CREATE_PLACEHOLDERS: Partial<Record<Field, string>> = { name: "mis. Kelas 5A", schoolName: "SD Negeri ..." }
const PLACEHOLDERS: Partial<Record<Field, string>> = { academicYear: "2025/2026", defaultDurationMinutes: "60" }

/** Form values and validation errors for one class template. */
export function useClassTemplateForm() {
  const [values, setValues] = useState(EMPTY_CLASS_TEMPLATE)
  const [errors, setErrors] = useState<ClassTemplateErrors>({})

  return {
    values,
    errors,
    change: (field: Field, value: string) => setValues((prev) => ({ ...prev, [field]: value })),
    reset: (next: ClassTemplateForm = EMPTY_CLASS_TEMPLATE) => {
      setValues(next)
      setErrors({})
    },
    validate: (): CreateClassInput | null => {
      const result = validateClassTemplate(values)
      setErrors(Either.isLeft(result) ? result.left : {})
      return Either.getOrNull(result)
    }
  }
}

/** The class template fields, stacked in the create form and two columns wide in the editor. */
export function ClassTemplateFields({
  form,
  mode
}: {
  form: ReturnType<typeof useClassTemplateForm>
  mode: "create" | "edit"
}) {
  const prefix = useId()
  const create = mode === "create"
  const wide = create ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"

  const field = (name: Field, control: (id: string) => ReactNode, className = "space-y-1.5") => {
    const id = `${prefix}-${name}`
    const error = form.errors[name]
    return (
      <div className={className}>
        <Label htmlFor={id}>{LABELS[mode][name]}</Label>
        {control(id)}
        {error === undefined ? null : (
          <p id={`${id}-error`} className="text-caption text-danger-600" role="alert">
            {error}
          </p>
        )}
      </div>
    )
  }

  const input = (name: Field, props: { type?: string; min?: number; autoComplete?: string } = {}) =>
    field(
      name,
      (id) => {
        const error = form.errors[name]
        return (
          <Input
            id={id}
            value={form.values[name]}
            onChange={(e) => form.change(name, e.target.value)}
            placeholder={PLACEHOLDERS[name] ?? (create ? CREATE_PLACEHOLDERS[name] : undefined)}
            aria-invalid={props.type === undefined ? error !== undefined : undefined}
            aria-describedby={error === undefined ? undefined : `${id}-error`}
            {...props}
          />
        )
      },
      name === "name" || name === "schoolName" ? wide : undefined
    )

  const select = (name: Field, options: ReadonlyArray<{ value: string; label: string }>, className?: string) =>
    field(
      name,
      (id) => (
        <Select value={form.values[name]} onValueChange={(next) => form.change(name, next)}>
          <SelectTrigger
            id={id}
            aria-invalid={name === "defaultExamType" ? form.errors[name] !== undefined : undefined}
          >
            <SelectValue placeholder="Pilih semester" />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ),
      className
    )

  return (
    <div className={`grid grid-cols-1 gap-3 ${create ? "sm:grid-cols-2" : "md:grid-cols-2"}`}>
      {input("name", create ? { autoComplete: "off" } : {})}
      {input("schoolName")}
      {input("academicYear")}
      {select("semester", SEMESTER_OPTIONS)}
      {select("defaultExamType", EXAM_TYPE_OPTIONS, wide)}
      {input("defaultDurationMinutes", { type: "number", min: 1 })}
      {input("defaultExamDate", { type: "date" })}
      {field(
        "defaultInstructions",
        (id) => (
          <Textarea
            id={id}
            value={form.values.defaultInstructions}
            onChange={(e) => form.change("defaultInstructions", e.target.value)}
            placeholder="Kerjakan dengan teliti."
            rows={3}
          />
        ),
        create ? wide : "space-y-1.5 md:col-span-2"
      )}
    </div>
  )
}
