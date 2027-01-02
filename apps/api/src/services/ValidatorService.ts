import type { Question, ValidationStatus } from "@teacher-exam/shared"
import { Effect, Either } from "effect"
import { formatBabLabel, parseBabBlocks } from "../curriculum/parse-bab.js"
import { AiGenerationError } from "../errors"
import { diagramValidationReason } from "../lib/ai-generate-mappers"
import type { GroundingMode } from "../lib/prompt-blocks"
import { mergeValidationStatus, validationFailureFallback } from "../lib/validation-status"
import { buildValidatorPrompt } from "../lib/validator-prompt"
import type { AiService } from "./AiService"

const CHUNK_SIZE = 5
const MAX_CONCURRENCY = 3

export interface ValidateBatchParams {
  aiService: AiService
  exam: {
    subject: string
    grade: number
    examType: string
  }
  curriculumText: string
  sourceMode?: GroundingMode
  questions: ReadonlyArray<Question>
}

export interface QuestionValidationUpdate {
  id: string
  validationStatus: ValidationStatus
  validationReason: string
}

function chunkArray<T>(items: ReadonlyArray<T>, size: number): Array<Array<T>> {
  const chunks: Array<Array<T>> = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size) as Array<T>)
  }
  return chunks
}

const TEACHER_PDF_MARKER = "--- Materi PDF Guru ---"
const LEGACY_STRUCTURAL =
  /^(LaTeX|FigureSpec|Kunci tidak sesuai diagram|Diagram |Teks kunci tidak berisi|Batas diagram)/

/** Narrows corpus text to the chapters a chunk's questions name; unmatched topics keep everything. */
function chapterScope(curriculumText: string) {
  const markerAt = curriculumText.indexOf(TEACHER_PDF_MARKER)
  const corpus = markerAt < 0 ? curriculumText : curriculumText.slice(0, markerAt)
  const pdf = markerAt < 0 ? "" : `\n\n${curriculumText.slice(markerAt)}`
  const chapters = parseBabBlocks(corpus)
  const chapterOf = (question: Question) => {
    const topic = (question.topic ?? "").trim().toLowerCase().replace(/^\d+[.)]\s+/, "")
    const bab = /^bab\s+(\d+)/.exec(topic)?.[1]
    return chapters.find((c) => bab !== undefined ? c.num === Number(bab) : c.title.toLowerCase() === topic)
  }
  return {
    enabled: chapters.length > 1,
    order: (question: Question) => chapterOf(question)?.num ?? 0,
    materialFor: (chunk: ReadonlyArray<Question>) => {
      const used = new Set(chunk.map((question) => chapterOf(question)))
      if (used.has(undefined) || used.size === chapters.length) return curriculumText
      return chapters.filter((c) => used.has(c))
        .map((c) => `## ${formatBabLabel(c.num, c.title)}\n${c.body}`).join("\n\n") + pdf
    }
  }
}

function structuralVerdict(question: Question): { status: ValidationStatus | null; reason: string | null } {
  const reasons = question.qualityFindings !== undefined
    ? question.qualityFindings.map((finding) => finding.message)
    : [
      ...(question.validationReason ?? "").split("\n").filter((line) => LEGACY_STRUCTURAL.test(line)),
      diagramValidationReason(question, "edit")
    ].filter((reason): reason is string => reason !== null)
  return reasons.length > 0
    ? { status: "needs_review", reason: [...new Set(reasons)].join("\n") }
    : { status: null, reason: null }
}

function validateChunk(
  params: ValidateBatchParams,
  curriculumText: string,
  chunk: ReadonlyArray<Question>
): Effect.Effect<ReadonlyArray<{ number: number; status: ValidationStatus; reason: string }>> {
  return Effect.gen(function*() {
    const { aiService, exam, sourceMode } = params
    const { system, user } = buildValidatorPrompt({
      exam,
      curriculumText,
      sourceMode,
      questions: chunk
    })

    const result = yield* Effect.either(
      aiService.validateCurriculum({
        system,
        user,
        expectedCount: chunk.length
      })
    )

    if (Either.isLeft(result)) {
      const cause = result.left instanceof AiGenerationError
        ? String(result.left.cause)
        : String(result.left)
      const fallback = validationFailureFallback(cause)
      return chunk.map((q) => ({
        number: q.number,
        status: fallback.validationStatus,
        reason: fallback.validationReason
      }))
    }

    return result.right.map((item) => ({
      number: item.number,
      status: item.status,
      reason: item.reason
    }))
  })
}

export function validateQuestionBatch(
  params: ValidateBatchParams
): Effect.Effect<ReadonlyArray<QuestionValidationUpdate>> {
  return Effect.gen(function*() {
    const { curriculumText, questions } = params
    if (questions.length === 0) return []

    const scope = chapterScope(params.sourceMode === "pdf_guru" ? "" : curriculumText)
    const ordered = scope.enabled ? [...questions].sort((a, b) => scope.order(a) - scope.order(b)) : questions
    const chunks = chunkArray(ordered, CHUNK_SIZE)
    const chunkResults = yield* Effect.forEach(
      chunks,
      (chunk) => validateChunk(params, scope.enabled ? scope.materialFor(chunk) : curriculumText, chunk),
      { concurrency: MAX_CONCURRENCY }
    )

    const byNumber = new Map<number, { status: ValidationStatus; reason: string }>()
    for (const chunk of chunkResults) {
      for (const item of chunk) {
        byNumber.set(item.number, { status: item.status, reason: item.reason })
      }
    }

    return questions.map((question) => {
      const fallback = validationFailureFallback("missing from AI output")
      const curriculum = byNumber.get(question.number) ?? {
        status: fallback.validationStatus,
        reason: fallback.validationReason
      }
      const merged = mergeValidationStatus(structuralVerdict(question), curriculum)
      return {
        id: question.id,
        validationStatus: merged.validationStatus,
        validationReason: merged.validationReason
      }
    })
  })
}
