import type {
  BankSheet,
  BrowseBankSheetsQuery,
  PaginatedBankSheetsResponse,
  PaginatedPublicBankSheetsResponse,
  UpdateBankSheetInput,
  UseBankSheetInput,
  UseBankSheetResponse
} from "@teacher-exam/shared"
import {
  BankSheetSchema,
  PaginatedBankSheetsResponseSchema,
  PaginatedPublicBankSheetsResponseSchema,
  UseBankSheetResponseSchema
} from "@teacher-exam/shared"
import type { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { fetchDecoded } from "./core.js"

function buildBankSheetsQueryParams(query: BrowseBankSheetsQuery = {}): string {
  const params = new URLSearchParams()
  if (query.subject) params.set("subject", query.subject)
  if (query.grade !== undefined) params.set("grade", String(query.grade))
  if (query.difficulty) params.set("difficulty", query.difficulty)
  if (query.topic) params.set("topic", query.topic)
  if (query.author) params.set("author", query.author)
  if (query.search) params.set("search", query.search)
  if (query.sort) params.set("sort", query.sort)
  if (query.page !== undefined) params.set("page", String(query.page))
  if (query.limit !== undefined) params.set("limit", String(query.limit))
  return params.toString()
}

export const bankApi = {
  browseSheets: (
    query: BrowseBankSheetsQuery = {}
  ): Promise<Either.Either<PaginatedBankSheetsResponse, ApiClientFailure>> => {
    const qs = buildBankSheetsQueryParams(query)
    return fetchDecoded(`/bank/sheets${qs ? `?${qs}` : ""}`, PaginatedBankSheetsResponseSchema)
  },
  browsePublicSheets: (
    query: BrowseBankSheetsQuery = {}
  ): Promise<Either.Either<PaginatedPublicBankSheetsResponse, ApiClientFailure>> => {
    const qs = buildBankSheetsQueryParams(query)
    return fetchDecoded(`/bank/sheets/public${qs ? `?${qs}` : ""}`, PaginatedPublicBankSheetsResponseSchema)
  },
  useSheet: (
    input: UseBankSheetInput
  ): Promise<Either.Either<UseBankSheetResponse, ApiClientFailure>> =>
    fetchDecoded("/bank/use-sheet", UseBankSheetResponseSchema, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  getSheet: (id: string): Promise<Either.Either<BankSheet, ApiClientFailure>> =>
    fetchDecoded(`/bank/sheets/${id}`, BankSheetSchema),
  updateSheet: (
    id: string,
    body: UpdateBankSheetInput
  ): Promise<Either.Either<BankSheet, ApiClientFailure>> =>
    fetchDecoded(`/bank/sheets/${id}`, BankSheetSchema, {
      method: "PATCH",
      body: JSON.stringify(body)
    })
}
