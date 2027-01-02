import type { GeneratedQuestion } from "@teacher-exam/shared"
import { Duration, Effect, Either } from "effect"
import { AiGenerationError } from "../errors"
import type { AiService } from "../services/AiService"
import { failureReasonForNumber, generatedDiagramNeedsRetry, makeFakeQuestionShape } from "./ai-generate-mappers"
import { annotateTrace, withTraceDeadline, withTraceTags } from "./ai-tracing"
import { aiTimeoutError } from "./effect-ai/errors"
import type { PlannedSlot } from "./generation-plan"
import { type LatexValidationResult, validateGeneratedQuestionLatex } from "./latex-validator"
import { parseGeneratedQuestions } from "./parse-generated-questions"
import { buildExamPrompt, type BuildPromptInput } from "./prompt"

/** Repair rounds after the first attempt; each asks only for missing or invalid questions. */
export const MAX_REPAIR_ROUNDS = 2
const MAX_PARALLEL_PARTS = 5

export interface AcceptedQuestion {
  question: GeneratedQuestion
  latex: LatexValidationResult
}

export interface GeneratedSheet {
  accepted: Map<number, AcceptedQuestion>
  failures: Map<number, string>
  repairRounds: number
}

interface SheetRequest {
  aiService: AiService
  prompt: BuildPromptInput
  parts: ReadonlyArray<ReadonlyArray<PlannedSlot>>
  pdfBytes?: Buffer | undefined
  figures: boolean
  validateLatex: boolean
  deadline: number
}

/** Fails with the timeout error, interrupting the call, once `deadline` passes. */
export function withinDeadline<A>(effect: Effect.Effect<A, AiGenerationError>, deadline: number) {
  return withTraceDeadline(
    deadline,
    Effect.suspend(() =>
      effect.pipe(
        Effect.timeoutFail({
          duration: Duration.millis(Math.max(0, deadline - Date.now())),
          onTimeout: () => aiTimeoutError()
        })
      )
    )
  )
}

function simulatedReply(count: number): string {
  return JSON.stringify(Array.from({ length: count }, (_, i) => ({
    ...makeFakeQuestionShape(i + 1),
    ...(i === count - 1 ? { correct_answer: "z" } : {})
  })))
}

function isRetryable(error: AiGenerationError): boolean {
  return error.kind === "transient" || error.kind === "timeout" || error.kind === "decode_failed"
}

function generatePart(
  request: SheetRequest,
  part: ReadonlyArray<PlannedSlot>,
  sheet: GeneratedSheet,
  index: number
) {
  return Effect.gen(function*() {
    const parallel = request.parts.length > 1
    const simulate = process.env["DEV_SIMULATE_SALVAGE"] === "1"
    const flawed = new Set<number>()
    const isDone = (slot: PlannedSlot) => sheet.accepted.has(slot.number) && !flawed.has(slot.number)
    let lastError: AiGenerationError | undefined

    for (let round = 0; round <= MAX_REPAIR_ROUNDS; round++) {
      const open = part.filter((slot) => !isDone(slot))
      if (open.length === 0 || (round > 0 && Date.now() >= request.deadline)) break
      const repairing = open.length < part.length
      if (round > 0) sheet.repairRounds += 1
      const { system, user } = buildExamPrompt(
        repairing || parallel
          ? {
            ...request.prompt,
            totalSoal: open.length,
            plan: open.map((slot, i) => ({ ...slot, number: i + 1 })),
            avoidTexts: repairing ? [...sheet.accepted.values()].slice(0, 20).map((a) => a.question.text) : undefined
          }
          : request.prompt
      )
      const raw = simulate
        ? Either.right(simulatedReply(part.length))
        : yield* Effect.either(withinDeadline(
          withTraceTags(
            {
              stage: round === 0 ? "generate" : "repair",
              requested: open.length,
              ...(parallel ? { part: index + 1 } : {})
            },
            request.aiService.generateRaw({
              system,
              user,
              figures: request.figures,
              ...(request.pdfBytes !== undefined ? { pdfBytes: request.pdfBytes } : {})
            })
          ),
          request.deadline
        ))
      if (Either.isLeft(raw)) {
        lastError = raw.left
        if (parallel && !repairing && round === 0 && isRetryable(raw.left)) continue
        break
      }

      const parsed = parseGeneratedQuestions(raw.right, open.length)
      if (Either.isLeft(parsed)) {
        lastError = parsed.left
        continue
      }
      for (const item of parsed.right.valid) {
        const slot = open[item.number - 1]
        if (slot === undefined) continue
        const question = { ...item, number: slot.number }
        const latex: LatexValidationResult = request.validateLatex
          ? validateGeneratedQuestionLatex(question)
          : { _tag: "valid" }
        sheet.accepted.set(slot.number, { question, latex })
        if (latex._tag === "invalid" || generatedDiagramNeedsRetry(question)) flawed.add(slot.number)
        else flawed.delete(slot.number)
      }
      open.forEach((slot, i) => {
        if (!sheet.accepted.has(slot.number)) {
          sheet.failures.set(
            slot.number,
            failureReasonForNumber(i + 1, parsed.right.failed, parsed.right.missingNumbers)
          )
        }
      })
      if (simulate) break
    }
    return lastError
  })
}

/** Generates every part, keeping valid questions and repairing only the rest within the deadline. */
export function generateQuestions(request: SheetRequest): Effect.Effect<GeneratedSheet, AiGenerationError> {
  return Effect.gen(function*() {
    const sheet: GeneratedSheet = { accepted: new Map(), failures: new Map(), repairRounds: 0 }
    const errors = yield* Effect.forEach(
      request.parts,
      (part, index) => generatePart(request, part, sheet, index),
      { concurrency: MAX_PARALLEL_PARTS }
    )
    yield* annotateTrace({ parts: request.parts.length, repair_rounds: sheet.repairRounds })
    if (sheet.accepted.size === 0) {
      return yield* Effect.fail(
        errors.find((error) => error !== undefined) ??
          new AiGenerationError({ cause: "AI generation produced no output" })
      )
    }
    return sheet
  })
}
