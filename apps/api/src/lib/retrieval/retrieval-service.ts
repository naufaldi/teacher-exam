import type { SqlClient } from "@effect/sql/SqlClient"
import type { ExamSubject, SourceMode } from "@teacher-exam/shared"
import { Data, Effect, Either } from "effect"
import type { ApiDatabaseError } from "../../api/errors/http"
import type { CurriculumReadError } from "../../api/services/curriculum-service"
import { CurriculumService } from "../../api/services/curriculum-service"
import type { DbClient } from "../../api/services/db"
import { logAiEvent } from "../ai-log"
import { annotateRetrieval } from "../ai-tracing"
import { TEACHER_PDF_SECTION } from "../source-page"
import { agenticSearch } from "./agentic-search"
import { corpusTopics, searchCorpus } from "./corpus-search"
import { splitTopics } from "./select-chunks"

export class InsufficientMateriError extends Data.TaggedError("InsufficientMateriError")<{
  message: string
}> {}

/** Content-free description of one retrieval, safe for logs and traces. */
export interface RetrievalSummary {
  readonly status: "ok" | "low_relevance" | "error"
  readonly chunks: number
  readonly matchedChunks: number
  readonly topics: number
  readonly lowRelevanceTopics: number
  readonly chars: number
  readonly steps: ReadonlyArray<string>
}

export interface RetrievalContext {
  readonly curriculumText: string
  readonly retrievalTrace: ReadonlyArray<string>
  readonly summary: RetrievalSummary
}

type Counts = Pick<RetrievalSummary, "chunks" | "matchedChunks" | "steps"> & {
  readonly relevance: ReadonlyArray<boolean>
}

function summarize(
  sourceMode: SourceMode,
  counts: Counts,
  chars: number,
  failed = false
): Effect.Effect<RetrievalSummary> {
  const lowRelevanceTopics = counts.relevance.filter((relevant) => !relevant).length
  const summary: RetrievalSummary = {
    status: failed ? "error" : lowRelevanceTopics > 0 ? "low_relevance" : "ok",
    chunks: counts.chunks,
    matchedChunks: counts.matchedChunks,
    topics: counts.relevance.length,
    lowRelevanceTopics,
    chars,
    steps: [...new Set(counts.steps)]
  }
  if (summary.status !== "ok") logAiEvent("api.ai.retrieval", "warn", { sourceMode, ...summary })
  return Effect.as(
    annotateRetrieval({
      status: summary.status,
      chunks: summary.chunks,
      matched_chunks: summary.matchedChunks,
      topics: summary.topics,
      low_relevance_topics: lowRelevanceTopics,
      chars,
      steps: summary.steps.join(",")
    }),
    summary
  )
}

/** Topics for a PDF-only sheet: the free topic, plus any listed topics it does not already cover. */
function pdfTopics(topics: ReadonlyArray<string>, freeTopic: string | undefined): ReadonlyArray<string> {
  const free = freeTopic?.trim() ?? ""
  if (free === "") return splitTopics(topics)
  return splitTopics([free, ...topics.filter((topic) => !free.toLowerCase().includes(topic.trim().toLowerCase()))])
}

export function appendTeacherPdfMaterial(curriculumText: string, pdfMaterial: string): string {
  return pdfMaterial.trim().length > 0
    ? `${curriculumText}\n\n${TEACHER_PDF_SECTION}\n\n${pdfMaterial}`
    : curriculumText
}

/**
 * Resolves the material for one generation. Textbook passages are ranked in memory; only teacher PDF
 * chunks come from the database. A database error fails PDF-only retrieval and is recorded otherwise.
 */
export function resolveRetrievalContext(input: {
  userId: string
  sourceMode: SourceMode
  subject: string
  grade: number
  topics: ReadonlyArray<string>
  freeTopic?: string | undefined
  pdfTopics?: ReadonlyArray<string> | undefined
  pdfUploadId?: string | undefined
  includePdfExcerpts?: boolean | undefined
  questionCount?: number | undefined
}): Effect.Effect<
  RetrievalContext,
  ApiDatabaseError | CurriculumReadError | InsufficientMateriError,
  DbClient | SqlClient | CurriculumService
> {
  return Effect.gen(function*() {
    const searchPdf = (docId: string, topics: ReadonlyArray<string>) =>
      agenticSearch({
        query: topics.join(" "),
        topics,
        questionCount: input.questionCount,
        docIds: [docId],
        source: "teacher_pdf",
        ownerUserId: input.userId
      })

    if (input.sourceMode === "pdf_guru") {
      if (!input.pdfUploadId) {
        return yield* Effect.fail(new InsufficientMateriError({ message: "PDF materi wajib dipilih." }))
      }
      const topics = pdfTopics(input.topics, input.freeTopic)
      const pdf = yield* searchPdf(input.pdfUploadId, topics).pipe(
        Effect.tapError(() =>
          summarize(
            input.sourceMode,
            {
              chunks: 0,
              matchedChunks: 0,
              relevance: topics.map(() => true),
              steps: ["pdf-error"]
            },
            0,
            true
          )
        )
      )
      if (pdf.material.trim().length < 50) {
        return yield* Effect.fail(new InsufficientMateriError({ message: "Materi PDF tidak cukup untuk topik ini." }))
      }
      return {
        curriculumText: pdf.material,
        retrievalTrace: pdf.trace,
        summary: yield* summarize(input.sourceMode, pdf, pdf.material.length)
      }
    }

    const curriculum = yield* CurriculumService
    const markdown = yield* curriculum.getText(input.subject as ExamSubject, input.grade)
    const corpus = searchCorpus(markdown, input.topics, input.questionCount)
    let curriculumText = corpus.material
    let counts: Counts = corpus
    let trace: ReadonlyArray<string> = corpus.steps
    let failed = false

    if (input.sourceMode === "combine" && input.pdfUploadId && input.includePdfExcerpts !== false) {
      const pdf = yield* Effect.either(searchPdf(input.pdfUploadId, input.pdfTopics ?? corpusTopics(input.topics)))
      if (Either.isLeft(pdf)) {
        failed = true
        counts = { ...corpus, steps: [...corpus.steps, "pdf-error"] }
        trace = counts.steps
      } else {
        curriculumText = appendTeacherPdfMaterial(corpus.material, pdf.right.material)
        counts = {
          chunks: corpus.chunks + pdf.right.chunks,
          matchedChunks: corpus.matchedChunks + pdf.right.matchedChunks,
          relevance: corpus.relevance.map((relevant, index) =>
            relevant || pdf.right.relevance[input.pdfTopics !== undefined ? 0 : index] === true
          ),
          steps: [...corpus.steps, ...pdf.right.steps.map((step) => `pdf-${step}`)]
        }
        trace = [...corpus.steps, ...pdf.right.trace]
      }
    }

    return {
      curriculumText,
      retrievalTrace: trace,
      summary: yield* summarize(input.sourceMode, counts, curriculumText.length, failed)
    }
  })
}
