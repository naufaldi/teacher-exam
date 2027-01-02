import {
  BankSheetSchema,
  type BrowseBankSheetsQuery,
  PaginatedBankSheetsResponseSchema,
  PaginatedPublicBankSheetsResponseSchema,
  type UpdateBankSheetInput,
  type UseBankSheetInput,
  UseBankSheetResponseSchema
} from "@teacher-exam/shared"
import { fetchDecoded, jsonBody } from "./core.js"

const QUERY_KEYS = ["subject", "grade", "difficulty", "topic", "author", "search", "sort", "page", "limit"] as const
const NUMERIC_KEYS: ReadonlySet<string> = new Set(["grade", "page", "limit"])

function withQuery(path: string, query: BrowseBankSheetsQuery): string {
  const params = new URLSearchParams()
  for (const key of QUERY_KEYS) {
    const value = query[key]
    if (value || (value !== undefined && NUMERIC_KEYS.has(key))) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

export const bankApi = {
  browseSheets: (query: BrowseBankSheetsQuery = {}) =>
    fetchDecoded(withQuery("/bank/sheets", query), PaginatedBankSheetsResponseSchema),
  browsePublicSheets: (query: BrowseBankSheetsQuery = {}) =>
    fetchDecoded(withQuery("/bank/sheets/public", query), PaginatedPublicBankSheetsResponseSchema),
  useSheet: (input: UseBankSheetInput) =>
    fetchDecoded("/bank/use-sheet", UseBankSheetResponseSchema, jsonBody("POST", input)),
  getSheet: (id: string) => fetchDecoded(`/bank/sheets/${id}`, BankSheetSchema),
  updateSheet: (id: string, body: UpdateBankSheetInput) =>
    fetchDecoded(`/bank/sheets/${id}`, BankSheetSchema, jsonBody("PATCH", body))
}
