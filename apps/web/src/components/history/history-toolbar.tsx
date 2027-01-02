import type { ExamSubject } from "@teacher-exam/shared"
import { ArrowUpDown } from "lucide-react"
import {
  type FilterOption,
  FilterSearchInput,
  FilterSegmentedTabs,
  FilterSelect,
  FilterToolbar,
  gradeOptions,
  subjectOptions
} from "../shared/filter-toolbar.js"

export type HistoryFilters = {
  status: "all" | "final" | "draft"
  subject: "all" | ExamSubject
  grade: string
  period: "all" | "7d" | "30d" | "this_semester"
  sort: "terbaru" | "terlama" | "judul"
  query: string
}

export const INITIAL_HISTORY_FILTERS: HistoryFilters = {
  status: "all",
  subject: "all",
  grade: "all",
  period: "all",
  sort: "terbaru",
  query: ""
}

type Options<K extends keyof HistoryFilters> = Array<FilterOption<HistoryFilters[K]>>

const STATUS_TABS: Array<{ id: HistoryFilters["status"]; label: string }> = [
  { id: "all", label: "Semua" },
  { id: "final", label: "Final" },
  { id: "draft", label: "Draft" }
]

const SUBJECT_FILTER_OPTIONS = subjectOptions("all")
const GRADE_OPTIONS = gradeOptions("all")

const PERIOD_OPTIONS: Options<"period"> = [
  { value: "all", label: "Semua periode" },
  { value: "7d", label: "7 hari terakhir" },
  { value: "30d", label: "30 hari terakhir" },
  { value: "this_semester", label: "Semester ini" }
]

const SORT_OPTIONS: Options<"sort"> = [
  { value: "terbaru", label: "Terbaru" },
  { value: "terlama", label: "Terlama" },
  { value: "judul", label: "Judul (A–Z)" }
]

interface HistoryToolbarProps {
  filters: HistoryFilters
  isFiltered: boolean
  matchCount: number
  totalCount: number
  onChange: (filters: HistoryFilters) => void
  onReset: () => void
}

export function HistoryToolbar(
  { filters, isFiltered, matchCount, onChange, onReset, totalCount }: HistoryToolbarProps
) {
  const bind = <K extends keyof HistoryFilters>(key: K) => ({
    value: filters[key],
    onChange: (value: HistoryFilters[K]) => onChange({ ...filters, [key]: value })
  })

  return (
    <FilterToolbar isFiltered={isFiltered} matchCount={matchCount} onReset={onReset} totalCount={totalCount}>
      <FilterSegmentedTabs options={STATUS_TABS} {...bind("status")} />
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect {...bind("subject")} options={SUBJECT_FILTER_OPTIONS} ariaLabel="Filter mata pelajaran" />
        <FilterSelect {...bind("grade")} options={GRADE_OPTIONS} ariaLabel="Filter kelas" />
        <FilterSelect {...bind("period")} options={PERIOD_OPTIONS} ariaLabel="Filter periode" />
      </div>
      <div className="ml-auto flex items-center gap-2">
        <FilterSearchInput {...bind("query")} placeholder="Cari judul atau topik…" />
        <div className="relative">
          <ArrowUpDown
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary pointer-events-none"
          />
          <FilterSelect {...bind("sort")} options={SORT_OPTIONS} ariaLabel="Urutkan" className="pl-8" />
        </div>
      </div>
    </FilterToolbar>
  )
}
