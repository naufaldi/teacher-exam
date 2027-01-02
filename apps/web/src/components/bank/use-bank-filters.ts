import type { BankSort, BrowseBankSheetsQuery, ExamDifficulty, ExamSubject } from "@teacher-exam/shared"
import { useState } from "react"

export type BankFilters = {
  search: string
  subject: "" | ExamSubject
  grade: string
  difficulty: "" | ExamDifficulty
  topic: string
  author: string
  sort: BankSort
}

const INITIAL_FILTERS: BankFilters = {
  search: "",
  subject: "",
  grade: "",
  difficulty: "",
  topic: "",
  author: "",
  sort: "terbaru"
}

/** Filter and paging state of a bank listing; any filter change returns to the first page. */
export function useBankFilters(includeAuthor: boolean, initialLimit: number) {
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(initialLimit)
  const [filters, setFilters] = useState(INITIAL_FILTERS)
  const { difficulty, grade, sort, subject } = filters
  const [topic, author, search] = [filters.topic.trim(), filters.author.trim(), filters.search.trim()]

  const apply = (next: BankFilters) => {
    setPage(1)
    setFilters(next)
  }

  const query: BrowseBankSheetsQuery = {
    page,
    limit,
    sort,
    ...(subject ? { subject } : {}),
    ...(grade ? { grade: Number(grade) } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(topic ? { topic } : {}),
    ...(includeAuthor && author ? { author } : {}),
    ...(search ? { search } : {})
  }

  return {
    filters,
    includeAuthor,
    isFiltered: Boolean(subject || grade || difficulty || topic || author || search),
    setField: <K extends keyof BankFilters>(key: K, value: BankFilters[K]) => apply({ ...filters, [key]: value }),
    reset: () => apply(INITIAL_FILTERS),
    query,
    page,
    setPage,
    limit,
    changeLimit: (next: number) => {
      setLimit(next)
      setPage(1)
    }
  }
}
