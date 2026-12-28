import type { ExamSubject } from "@teacher-exam/shared"
import { ArrowUpDown } from "lucide-react"
import { SUBJECT_OPTIONS } from "../../lib/subjects"
import { FilterSearchInput, FilterSegmentedTabs, FilterSelect, FilterToolbar } from "../shared/filter-toolbar.js"

export type StatusFilter = "all" | "final" | "draft"
export type SubjectFilter = "all" | ExamSubject
export type GradeFilter = "all" | "1" | "2" | "3" | "4" | "5" | "6"
export type PeriodFilter = "all" | "7d" | "30d" | "this_semester"
export type SortOrder = "terbaru" | "terlama" | "judul"

interface HistoryToolbarProps {
  status: StatusFilter
  subject: SubjectFilter
  grade: GradeFilter
  period: PeriodFilter
  sort: SortOrder
  query: string
  isFiltered: boolean
  matchCount: number
  totalCount: number
  onStatusChange: (s: StatusFilter) => void
  onSubjectChange: (s: SubjectFilter) => void
  onGradeChange: (g: GradeFilter) => void
  onPeriodChange: (p: PeriodFilter) => void
  onSortChange: (s: SortOrder) => void
  onQueryChange: (q: string) => void
  onReset: () => void
}

const STATUS_TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: "all", label: "Semua" },
  { id: "final", label: "Final" },
  { id: "draft", label: "Draft" }
]

const SUBJECT_FILTER_OPTIONS: Array<{ value: SubjectFilter; label: string }> = [
  { value: "all", label: "Semua mapel" },
  ...SUBJECT_OPTIONS.map((subject) => ({ value: subject.value, label: subject.label }))
]

const GRADE_OPTIONS: Array<{ value: GradeFilter; label: string }> = [
  { value: "all", label: "Semua kelas" },
  { value: "1", label: "Kelas 1" },
  { value: "2", label: "Kelas 2" },
  { value: "3", label: "Kelas 3" },
  { value: "4", label: "Kelas 4" },
  { value: "5", label: "Kelas 5" },
  { value: "6", label: "Kelas 6" }
]

const PERIOD_OPTIONS: Array<{ value: PeriodFilter; label: string }> = [
  { value: "all", label: "Semua periode" },
  { value: "7d", label: "7 hari terakhir" },
  { value: "30d", label: "30 hari terakhir" },
  { value: "this_semester", label: "Semester ini" }
]

const SORT_OPTIONS: Array<{ value: SortOrder; label: string }> = [
  { value: "terbaru", label: "Terbaru" },
  { value: "terlama", label: "Terlama" },
  { value: "judul", label: "Judul (A–Z)" }
]

function HistoryToolbar({
  grade,
  isFiltered,
  matchCount,
  onGradeChange,
  onPeriodChange,
  onQueryChange,
  onReset,
  onSortChange,
  onStatusChange,
  onSubjectChange,
  period,
  query,
  sort,
  status,
  subject,
  totalCount
}: HistoryToolbarProps) {
  return (
    <FilterToolbar
      isFiltered={isFiltered}
      itemLabel="lembar"
      matchCount={matchCount}
      onReset={onReset}
      totalCount={totalCount}
    >
      <FilterSegmentedTabs options={STATUS_TABS} value={status} onChange={onStatusChange} />

      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          value={subject}
          onChange={onSubjectChange}
          options={SUBJECT_FILTER_OPTIONS}
          ariaLabel="Filter mata pelajaran"
        />
        <FilterSelect
          value={grade}
          onChange={onGradeChange}
          options={GRADE_OPTIONS}
          ariaLabel="Filter kelas"
        />
        <FilterSelect
          value={period}
          onChange={onPeriodChange}
          options={PERIOD_OPTIONS}
          ariaLabel="Filter periode"
        />
      </div>

      <div className="ml-auto flex items-center gap-2">
        <FilterSearchInput
          value={query}
          onChange={onQueryChange}
          placeholder="Cari judul atau topik…"
        />

        <div className="relative">
          <ArrowUpDown
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary pointer-events-none"
          />
          <FilterSelect
            value={sort}
            onChange={onSortChange}
            options={SORT_OPTIONS}
            ariaLabel="Urutkan"
            className="pl-8"
          />
        </div>
      </div>
    </FilterToolbar>
  )
}

export { HistoryToolbar }
