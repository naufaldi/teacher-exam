import type { BrowseBankSheetsQuery } from "@teacher-exam/shared"
import { useMemo, useState } from "react"
import type { BankDifficultyFilter, BankGradeFilter, BankSortFilter, BankSubjectFilter } from "./bank-toolbar.js"

type BankFilterState = {
  search: string
  subject: BankSubjectFilter
  grade: BankGradeFilter
  difficulty: BankDifficultyFilter
  topic: string
  author: string
  sort: BankSortFilter
}

const INITIAL_FILTERS: BankFilterState = {
  search: "",
  subject: "",
  grade: "",
  difficulty: "",
  topic: "",
  author: "",
  sort: "terbaru"
}

function buildQuery(
  filters: BankFilterState,
  page: number,
  limit: number,
  includeAuthor: boolean
): BrowseBankSheetsQuery {
  return {
    page,
    limit,
    sort: filters.sort,
    ...(filters.subject ? { subject: filters.subject } : {}),
    ...(filters.grade ? { grade: Number(filters.grade) } : {}),
    ...(filters.difficulty ? { difficulty: filters.difficulty } : {}),
    ...(filters.topic.trim() ? { topic: filters.topic.trim() } : {}),
    ...(includeAuthor && filters.author.trim() ? { author: filters.author.trim() } : {}),
    ...(filters.search.trim() ? { search: filters.search.trim() } : {})
  }
}

export function useBankFilters({ includeAuthor, limit }: { includeAuthor: boolean; limit: number }) {
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState<BankFilterState>(INITIAL_FILTERS)

  const setField = <K extends keyof BankFilterState>(key: K, value: BankFilterState[K]) => {
    setPage(1)
    setFilters((prev) => ({ ...prev, [key]: value }))
  }

  const query = useMemo(
    () => buildQuery(filters, page, limit, includeAuthor),
    [filters, page, limit, includeAuthor]
  )
  const isFiltered = Boolean(
    filters.subject || filters.grade || filters.difficulty || filters.topic.trim() || filters.author.trim() ||
      filters.search.trim()
  )
  const reset = () => {
    setPage(1)
    setFilters(INITIAL_FILTERS)
  }

  return {
    author: filters.author,
    difficulty: filters.difficulty,
    grade: filters.grade,
    isFiltered,
    onAuthorChange: (value: string) => setField("author", value),
    onDifficultyChange: (value: BankDifficultyFilter) => setField("difficulty", value),
    onGradeChange: (value: BankGradeFilter) => setField("grade", value),
    onSearchChange: (value: string) => setField("search", value),
    onSortChange: (value: BankSortFilter) => setField("sort", value),
    onSubjectChange: (value: BankSubjectFilter) => setField("subject", value),
    onTopicChange: (value: string) => setField("topic", value),
    page,
    query,
    reset,
    search: filters.search,
    setPage,
    sort: filters.sort,
    subject: filters.subject,
    topic: filters.topic
  }
}
