import type { ExamDraftMetadata } from "./exam-draft-store.js"

/** Sentence shown beside a disabled Preview Lembar button when header fields are empty. */
export function previewMetadataBlockReason(fields: ExamDraftMetadata): string | null {
  const missing = [
    fields.schoolName.trim() === "" && "nama sekolah",
    fields.academicYear.trim() === "" && "tahun pelajaran",
    fields.examType.trim() === "" && "jenis ujian",
    fields.examDate.trim() === "" && "tanggal ujian",
    !(fields.durationMinutes > 0) && "durasi"
  ].filter((label) => label !== false)
  if (missing.length === 0) return null
  if (missing.length === 1) return `Lengkapi ${missing[0]}.`
  return `Lengkapi ${missing.slice(0, -1).join(", ")}${missing.length > 2 ? "," : ""} dan ${missing.at(-1)}.`
}
