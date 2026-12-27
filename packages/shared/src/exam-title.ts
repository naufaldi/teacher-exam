export interface FormatExamTitleInput {
  subjectLabel: string
  grade: number
  examType: string
  examDate: string | null
  topics: ReadonlyArray<string>
}

const EXAM_TYPE_TITLE_LABELS: Readonly<Record<string, string>> = {
  latihan: "Latihan Soal",
  formatif: "Ulangan Harian",
  sts: "UTS",
  sas: "UAS",
  tka: "TKA"
}

export function examTypeLabel(examType: string): string {
  const trimmed = examType.trim()
  return EXAM_TYPE_TITLE_LABELS[trimmed.toLowerCase()] ?? trimmed
}

export function displayExamTitle(title: string): string {
  const segments = title.split(" / ")
  if (segments.length < 3 || !segments[1]?.startsWith("Kelas ")) return title
  return segments
    .map((segment, index) => (index === 2 ? examTypeLabel(segment) : segment))
    .join(" / ")
}

export function formatExamTitle(input: FormatExamTitleInput): string {
  const { examDate, examType, grade, subjectLabel, topics } = input

  const topicSegment = topics.join(", ")
  const typeSegment = examTypeLabel(examType) || topicSegment
  const dateSegment = examDate
    ? new Date(examDate).toLocaleDateString("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric"
    })
    : null

  const parts = [
    `${subjectLabel} / Kelas ${grade}`,
    ...(typeSegment ? [typeSegment] : []),
    ...(dateSegment ? [dateSegment] : [])
  ]

  return parts.join(" / ").slice(0, 80)
}
