import type { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import type { ApiDatabaseError } from "../../api/errors/http"
import type { DbClient } from "../../api/services/db"
import { formatChunkWithPage } from "../source-page"
import { type ChunkFilters, rankDocumentChunks, type RankedChunks } from "./search-chunks"

const MAX_AGENTIC_STEPS = 3

export type AgenticSearchInput = ChunkFilters & { readonly query: string }

export interface AgenticSearchResult {
  readonly material: string
  readonly trace: ReadonlyArray<string>
}

export function agenticSearch(
  input: AgenticSearchInput
): Effect.Effect<AgenticSearchResult, ApiDatabaseError, DbClient | SqlClient> {
  return Effect.gen(function*() {
    const trace: Array<string> = []
    const queries = [
      input.query,
      `${input.query} penjelasan materi`,
      `${input.query} contoh soal latihan`
    ].slice(0, MAX_AGENTIC_STEPS)

    const ranked: RankedChunks = yield* rankDocumentChunks(input, queries).pipe(
      Effect.catchAll(() => Effect.succeed({ perQuery: [], scanned: 0, capped: false }))
    )

    const seen = new Set<string>()
    const collected: Array<string> = []

    for (let step = 0; step < queries.length; step++) {
      const stepQuery = queries[step] ?? input.query
      const chunks = ranked.perQuery[step] ?? []

      trace.push(`step${step + 1}:${stepQuery}:${chunks.length}`)
      for (const chunk of chunks) {
        if (seen.has(chunk.id)) continue
        seen.add(chunk.id)
        collected.push(formatChunkWithPage(chunk.content, chunk.metadata))
      }
      if (collected.join("\n").length >= 4000) break
    }
    if (ranked.capped) trace.push(`scan-capped:${ranked.scanned}`)

    return {
      material: collected.join("\n\n"),
      trace
    }
  })
}
