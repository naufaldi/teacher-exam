import type { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../../api/errors/http"
import type { DbClient } from "../../api/services/db"
import { formatChunkWithPage } from "../source-page"
import { type ChunkFilters, loadDocumentChunks } from "./search-chunks"
import { chunkBudget, rankTopics, selectChunks, splitTopics } from "./select-chunks"

export type AgenticSearchInput = ChunkFilters & {
  readonly query: string
  readonly topics?: ReadonlyArray<string> | undefined
  readonly questionCount?: number | undefined
}

export interface AgenticSearchResult {
  readonly material: string
  readonly trace: ReadonlyArray<string>
  readonly chunks: number
  readonly matchedChunks: number
  /** Per topic, whether the document covers it. */
  readonly relevance: ReadonlyArray<boolean>
  readonly steps: ReadonlyArray<string>
}

/** Reads a document's chunks once and returns the passages for each topic in document order. */
export function agenticSearch(
  input: AgenticSearchInput
): Effect.Effect<AgenticSearchResult, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.map(loadDocumentChunks(input), ({ capped, chunks, scanned }) => {
    const topics = input.topics ?? splitTopics([input.query])
    const rankings = rankTopics(chunks.map((chunk) => chunk.content), topics)
    const selection = selectChunks(rankings, chunks.map((_, index) => index), chunkBudget(input.questionCount), true)
    const material = selection.indexes.map((index) => {
      const chunk = chunks[index]!
      return formatChunkWithPage(chunk.content, chunk.metadata)
    }).join("\n\n")
    return {
      material,
      trace: [...selection.steps, ...(capped ? [`scan-capped:${scanned}`] : [])],
      chunks: selection.indexes.length,
      matchedChunks: selection.matched,
      relevance: rankings.map((ranking) => ranking.relevant),
      steps: capped ? [...selection.steps, "scan-capped"] : selection.steps
    }
  })
}
