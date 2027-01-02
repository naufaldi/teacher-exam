import type { ClassEntity, CreateClassInput, ExamType, Semester } from "@teacher-exam/shared"
import { CreateClassInputSchema } from "@teacher-exam/shared"
import { Either, Schema } from "effect"
import type { ExamDraftMetadata } from "./exam-draft-store.js"

export const EXAM_TYPE_OPTIONS: ReadonlyArray<{ value: ExamType; label: string }> = [
  { value: "latihan", label: "Latihan Soal" },
  { value: "formatif", label: "Ulangan Harian" },
  { value: "sts", label: "UTS · Sumatif Tengah Semester" },
  { value: "sas", label: "UAS · Sumatif Akhir Semester" },
  { value: "tka", label: "TKA" }
]

export const SEMESTER_OPTIONS: ReadonlyArray<{ value: Semester; label: string }> = [
  { value: "ganjil", label: "Ganjil" },
  { value: "genap", label: "Genap" }
]

export type ClassTemplateForm = {
  name: string
  schoolName: string
  academicYear: string
  semester: Semester | ""
  defaultExamType: ExamType
  defaultExamDate: string
  defaultDurationMinutes: string
  defaultInstructions: string
}

export type ClassTemplateErrors = Partial<Record<keyof ClassTemplateForm, string>>

export const EMPTY_CLASS_TEMPLATE: ClassTemplateForm = {
  name: "",
  schoolName: "",
  academicYear: "",
  semester: "",
  defaultExamType: "formatif",
  defaultExamDate: "",
  defaultDurationMinutes: "",
  defaultInstructions: ""
}

/** Editable form values for a saved class template. */
export function classTemplateForm(cls: ClassEntity): ClassTemplateForm {
  return {
    name: cls.name,
    schoolName: cls.schoolName ?? "",
    academicYear: cls.academicYear ?? "",
    semester: cls.semester ?? "",
    defaultExamType: cls.defaultExamType ?? "formatif",
    defaultExamDate: cls.defaultExamDate ?? "",
    defaultDurationMinutes: cls.defaultDurationMinutes?.toString() ?? "",
    defaultInstructions: cls.defaultInstructions ?? ""
  }
}

/** Decodes a class template draft into an API payload, leaving out blank optional fields. */
export function buildClassTemplatePayload(
  draft: Omit<ClassTemplateForm, "defaultDurationMinutes"> & { defaultDurationMinutes: string | number }
) {
  const { academicYear, defaultExamType, name, schoolName, semester } = draft
  const defaultExamDate = draft.defaultExamDate.trim()
  const defaultInstructions = draft.defaultInstructions.trim()
  const duration = String(draft.defaultDurationMinutes).trim()
  const defaultDurationMinutes = duration === "" ? NaN : Number(duration)
  return Schema.decodeUnknownEither(CreateClassInputSchema)({
    name,
    schoolName,
    academicYear,
    defaultExamType,
    ...(semester === "" ? {} : { semester }),
    ...(defaultExamDate === "" ? {} : { defaultExamDate }),
    ...(Number.isInteger(defaultDurationMinutes) ? { defaultDurationMinutes } : {}),
    ...(defaultInstructions === "" ? {} : { defaultInstructions })
  })
}

const REQUIRED_FIELDS = ["name", "schoolName", "academicYear", "defaultExamType"] as const

/** Validates a class template form, reporting one message per invalid required field. */
export function validateClassTemplate(form: ClassTemplateForm): Either.Either<CreateClassInput, ClassTemplateErrors> {
  return Either.mapLeft(buildClassTemplatePayload(form), () => {
    const errors: ClassTemplateErrors = {}
    for (const field of REQUIRED_FIELDS) {
      const result = Schema.decodeUnknownEither(CreateClassInputSchema.fields[field] as Schema.Schema<string, string>)(
        form[field]
      )
      if (Either.isLeft(result)) errors[field] = result.left.message || "Wajib diisi"
    }
    return Object.keys(errors).length > 0 ? errors : { name: "Wajib diisi" }
  })
}

const SHEET_FIELDS = {
  schoolName: "schoolName",
  academicYear: "academicYear",
  semester: "semester",
  defaultExamType: "examType",
  defaultExamDate: "examDate",
  defaultDurationMinutes: "durationMinutes",
  defaultInstructions: "instructions"
} as const

export type SheetTemplateFields = Omit<ExamDraftMetadata, "schoolAddress" | "schoolLogo" | "semester"> & {
  semester: Semester
}

/** Sheet metadata a class template fills in; empty template fields are left out. */
export function sheetFieldsFromTemplate(cls: ClassEntity): Partial<SheetTemplateFields> {
  return Object.fromEntries(
    Object.entries(SHEET_FIELDS)
      .map(([field, sheetField]) => [sheetField, cls[field as keyof typeof SHEET_FIELDS]])
      .filter(([, value]) => (typeof value === "number" ? true : Boolean(value)))
  )
}

/** Class template payload from sheet metadata; a duration of zero or less is left out. */
export function buildTemplateFromSheet(name: string, sheet: ExamDraftMetadata) {
  const draft = Object.fromEntries(
    Object.entries(SHEET_FIELDS).map(([field, sheetField]) => [field, sheet[sheetField]])
  )
  return buildClassTemplatePayload({
    ...(draft as Omit<ClassTemplateForm, "name" | "defaultDurationMinutes">),
    name,
    defaultDurationMinutes: sheet.durationMinutes > 0 ? sheet.durationMinutes : ""
  })
}
