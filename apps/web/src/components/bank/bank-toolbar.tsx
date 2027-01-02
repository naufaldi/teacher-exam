import { SELECT_CLASS } from "../shared/filter-select-styles.js"
import {
  type FilterOption,
  FilterSearchInput,
  FilterSegmentedTabs,
  FilterSelect,
  FilterToolbar,
  gradeOptions,
  subjectOptions
} from "../shared/filter-toolbar.js"
import type { BankFilters, useBankFilters } from "./use-bank-filters.js"

export type BankTab = "mine" | "public"

type Option<K extends keyof BankFilters> = ReadonlyArray<FilterOption<BankFilters[K]>>

const SUBJECT_FILTER_OPTIONS = subjectOptions("")
const GRADE_OPTIONS = gradeOptions("")

const DIFFICULTY_OPTIONS: Option<"difficulty"> = [
  { value: "", label: "Semua tingkat" },
  { value: "mudah", label: "Mudah" },
  { value: "sedang", label: "Sedang" },
  { value: "sulit", label: "Sulit" },
  { value: "campuran", label: "Campuran" }
]

const SORT_OPTIONS: Option<"sort"> = [
  { value: "terbaru", label: "Terbaru" },
  { value: "kesulitan", label: "Kesulitan" }
]

const BANK_TABS: Array<{ id: BankTab; label: string }> = [
  { id: "mine", label: "Bank Saya" },
  { id: "public", label: "Bank Publik" }
]

interface BankToolbarProps {
  state: ReturnType<typeof useBankFilters>
  matchCount: number
  totalCount: number
  tabs?: { value: BankTab; onChange: (tab: BankTab) => void }
}

export function BankToolbar({ matchCount, state, tabs, totalCount }: BankToolbarProps) {
  const { filters, includeAuthor, isFiltered, reset, setField } = state
  const bind = <K extends keyof BankFilters>(key: K) => ({
    value: filters[key],
    onChange: (value: BankFilters[K]) => setField(key, value)
  })
  const textInput = (key: "topic" | "author", placeholder: string, label: string) => (
    <input
      type="text"
      value={filters[key]}
      onChange={(e) => setField(key, e.target.value)}
      placeholder={placeholder}
      className={`${SELECT_CLASS} min-w-[120px]`}
      aria-label={label}
    />
  )

  return (
    <FilterToolbar
      isFiltered={isFiltered}
      matchCount={matchCount}
      onReset={reset}
      totalCount={totalCount}
    >
      {tabs ? <FilterSegmentedTabs options={BANK_TABS} {...tabs} /> : null}
      <div className="flex flex-wrap items-center gap-2 basis-full min-w-0 md:basis-0 md:flex-1">
        <FilterSearchInput
          className="relative flex-1 min-w-[200px]"
          {...bind("search")}
          placeholder="Cari teks soal..."
          ariaLabel="Cari teks soal"
        />
        <FilterSelect {...bind("subject")} options={SUBJECT_FILTER_OPTIONS} ariaLabel="Filter mata pelajaran" />
        <FilterSelect {...bind("grade")} options={GRADE_OPTIONS} ariaLabel="Filter kelas" />
        {textInput("topic", "Topik...", "Filter topik")}
        <FilterSelect {...bind("difficulty")} options={DIFFICULTY_OPTIONS} ariaLabel="Filter tingkat kesulitan" />
        {includeAuthor ? textInput("author", "Penulis...", "Filter penulis") : null}
        <FilterSelect {...bind("sort")} options={SORT_OPTIONS} ariaLabel="Urutkan" />
      </div>
    </FilterToolbar>
  )
}
