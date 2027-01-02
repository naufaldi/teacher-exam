import type { BankSort, ExamDifficulty, ExamSubject } from "@teacher-exam/shared"
import { SUBJECT_OPTIONS } from "../../lib/subjects.js"
import { SELECT_CLASS } from "../shared/filter-select-styles.js"
import { FilterSearchInput, FilterSegmentedTabs, FilterSelect, FilterToolbar } from "../shared/filter-toolbar.js"

export type BankSubjectFilter = "" | ExamSubject
export type BankGradeFilter = "" | "1" | "2" | "3" | "4" | "5" | "6"
export type BankDifficultyFilter = "" | ExamDifficulty
export type BankSortFilter = BankSort
export type BankTab = "mine" | "public"

interface BankToolbarProps {
  tab?: BankTab
  search: string
  subject: BankSubjectFilter
  grade: BankGradeFilter
  difficulty: BankDifficultyFilter
  topic: string
  author: string
  sort: BankSortFilter
  showAuthorFilter?: boolean
  itemLabel?: string
  isFiltered: boolean
  matchCount: number
  totalCount: number
  onTabChange?: (tab: BankTab) => void
  onSearchChange: (value: string) => void
  onSubjectChange: (value: BankSubjectFilter) => void
  onGradeChange: (value: BankGradeFilter) => void
  onDifficultyChange: (value: BankDifficultyFilter) => void
  onTopicChange: (value: string) => void
  onAuthorChange: (value: string) => void
  onSortChange: (value: BankSortFilter) => void
  onReset: () => void
}

const SUBJECT_FILTER_OPTIONS: Array<{ value: BankSubjectFilter; label: string }> = [
  { value: "", label: "Semua mapel" },
  ...SUBJECT_OPTIONS.map((subject) => ({ value: subject.value, label: subject.label }))
]

const GRADE_OPTIONS: Array<{ value: BankGradeFilter; label: string }> = [
  { value: "", label: "Semua kelas" },
  ...(["1", "2", "3", "4", "5", "6"] as const).map((value) => ({ value, label: `Kelas ${value}` }))
]

const DIFFICULTY_OPTIONS: Array<{ value: BankDifficultyFilter; label: string }> = [
  { value: "", label: "Semua tingkat" },
  { value: "mudah", label: "Mudah" },
  { value: "sedang", label: "Sedang" },
  { value: "sulit", label: "Sulit" },
  { value: "campuran", label: "Campuran" }
]

const SORT_OPTIONS: Array<{ value: BankSortFilter; label: string }> = [
  { value: "terbaru", label: "Terbaru" },
  { value: "kesulitan", label: "Kesulitan" }
]

const BANK_TABS: Array<{ id: BankTab; label: string }> = [
  { id: "mine", label: "Bank Saya" },
  { id: "public", label: "Bank Publik" }
]

function BankToolbar({
  author,
  difficulty,
  grade,
  isFiltered,
  itemLabel = "soal",
  matchCount,
  onAuthorChange,
  onDifficultyChange,
  onGradeChange,
  onReset,
  onSearchChange,
  onSortChange,
  onSubjectChange,
  onTabChange,
  onTopicChange,
  search,
  showAuthorFilter = false,
  sort,
  subject,
  tab,
  topic,
  totalCount
}: BankToolbarProps) {
  return (
    <FilterToolbar
      isFiltered={isFiltered}
      itemLabel={itemLabel}
      matchCount={matchCount}
      onReset={onReset}
      totalCount={totalCount}
    >
      {onTabChange && tab ?
        <FilterSegmentedTabs options={BANK_TABS} value={tab} onChange={onTabChange} /> :
        null}

      <div className="flex flex-wrap items-center gap-2 basis-full min-w-0 md:basis-0 md:flex-1">
        <FilterSearchInput
          className="relative flex-1 min-w-[200px]"
          value={search}
          onChange={onSearchChange}
          placeholder="Cari teks soal..."
          ariaLabel="Cari teks soal"
        />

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

        <input
          type="text"
          value={topic}
          onChange={(e) => onTopicChange(e.target.value)}
          placeholder="Topik..."
          className={`${SELECT_CLASS} min-w-[120px]`}
          aria-label="Filter topik"
        />

        <FilterSelect
          value={difficulty}
          onChange={onDifficultyChange}
          options={DIFFICULTY_OPTIONS}
          ariaLabel="Filter tingkat kesulitan"
        />

        {showAuthorFilter ?
          (
            <input
              type="text"
              value={author}
              onChange={(e) => onAuthorChange(e.target.value)}
              placeholder="Penulis..."
              className={`${SELECT_CLASS} min-w-[120px]`}
              aria-label="Filter penulis"
            />
          ) :
          null}

        <FilterSelect
          value={sort}
          onChange={onSortChange}
          options={SORT_OPTIONS}
          ariaLabel="Urutkan"
        />
      </div>
    </FilterToolbar>
  )
}

export { BankToolbar }
