import type { SqlClient } from "@effect/sql/SqlClient"
import { exams, generationJobs, questions } from "@teacher-exam/db"
import { formatExamTitle, normalizeExamType, validateGenerateExamInput } from "@teacher-exam/shared"
import type { GenerateExamInput, Question } from "@teacher-exam/shared"
import { recordFunnelStage } from "@teacher-exam/shared/funnel"
import { Data, Effect, Either } from "effect"
import type { ApiDatabaseError } from "../api/errors/http"
import { runDb } from "../api/lib/db-effect"
import { batches, writeBatch } from "../api/lib/write-batch"
import { CurriculumReadError, CurriculumService } from "../api/services/curriculum-service"
import { DbClient } from "../api/services/db"
import type { ObjectStorage } from "../api/services/object-storage"
import { selectChosenBabText } from "../curriculum/bab-index.js"
import { isReadySibiPdfForGenerate } from "../curriculum/catalog.js"
import type { AiGenerationError } from "../errors"
import { type AiService } from "../services/AiService"
import {
  convertGeneratedToQuestion,
  examSubjectInsertFields,
  makePlaceholderQuestion,
  resolveInputSubjectLabel
} from "./ai-generate-mappers"
import { logAiEvent } from "./ai-log"
import { checkAnswerKeys } from "./answer-key-check"
import { attachTopicDiagram } from "./attach-topic-diagram"
import { EXAM_SUBJECT_ENUM_MIGRATE_MESSAGE, isExamSubjectEnumMismatch } from "./db-errors"
import { generationBudgetMs } from "./effect-ai/settings"
import { EXAM_TYPE_PROFILE, resolveComposition, resolveDifficultyDist } from "./exam-type-profile"
import { fetchExamWithQuestions } from "./exams-query"
import { type GeneratedSheet, generateQuestions, withinDeadline } from "./generate-questions"
import { createGenerationJob, type GenerationLease, ownsGenerationJob } from "./generation-job-service"
import { trackDirectGeneration, trackQueuedGenerationRequest } from "./generation-outcomes"
import { planGeneration, type PlannedSlot, splitGenerationPlan } from "./generation-plan"
import { normalizeGeneratedQuestionLatexFields } from "./normalize-matematika-latex.js"
import { loadReadyPdfUpload, requireOwnedPdfUpload, verifyReadyPdfUpload } from "./pdf-upload-service"
import { questionToRow } from "./question-mapper"
import { applyQualityFindings, checkSheetQuality, qualityScores, type SheetFindings } from "./question-quality-checks"
import { agenticSearch } from "./retrieval/agentic-search"
import {
  appendTeacherPdfMaterial,
  InsufficientMateriError,
  resolveRetrievalContext
} from "./retrieval/retrieval-service"
import { activeFunnelSink } from "./sentry"
import { shouldValidateLatexForGenerate, supportsFigures } from "./should-validate-latex.js"
import { citeQuestionSourcePage } from "./source-page"

class CompositionValidationError extends Data.TaggedError("CompositionValidationError")<{
  message: string
}> {}

/** Builds the stored questions for a generated sheet, with placeholders for gaps. */
function sheetQuestions(
  sheet: GeneratedSheet,
  plan: ReadonlyArray<PlannedSlot>,
  meta: {
    examId: string
    createdAt: Date
    reviewMode: "fast" | "slow"
    validateLatex: boolean
    topics: ReadonlyArray<string>
  }
): Array<Question> {
  return plan.map((slot) => {
    const accepted = sheet.accepted.get(slot.number)
    if (accepted === undefined) {
      const reason = sheet.failures.get(slot.number) ?? "Soal tidak ada dalam output AI."
      return {
        ...makePlaceholderQuestion(meta.examId, slot.number, meta.createdAt, reason),
        intendedType: slot.type,
        topic: slot.topic,
        difficulty: slot.difficulty
      }
    }
    const stored = meta.validateLatex ? normalizeGeneratedQuestionLatexFields(accepted.question) : accepted.question
    return convertGeneratedToQuestion(
      attachTopicDiagram(stored, meta.topics),
      {
        id: crypto.randomUUID(),
        examId: meta.examId,
        number: slot.number,
        status: meta.reviewMode === "fast" ? "accepted" : "pending",
        createdAt: meta.createdAt
      },
      accepted.latex
    )
  })
}

export type GenerateExamResult =
  | { readonly _tag: "success"; readonly body: Record<string, unknown>; readonly status: 201 }
  | { readonly _tag: "accepted"; readonly body: { examId: string; jobId: string }; readonly status: 202 }
  | { readonly _tag: "ai_error"; readonly message: string }
  | { readonly _tag: "database_error"; readonly message: string }
  | { readonly _tag: "validation_error"; readonly details: string }
  | { readonly _tag: "conflict_error"; readonly details: string }
  | { readonly _tag: "insufficient_materi"; readonly details: string }

export function pdfUploadLoadFailureToResult(
  err: { readonly status: number; readonly message: string }
): GenerateExamResult {
  if (err.status === 409) {
    return { _tag: "conflict_error", details: err.message }
  }
  return { _tag: "validation_error", details: err.message }
}

export function generateExam(
  userId: string,
  input: GenerateExamInput,
  aiService: AiService
): Effect.Effect<
  GenerateExamResult,
  AiGenerationError | ApiDatabaseError | CurriculumReadError,
  DbClient | SqlClient | CurriculumService | ObjectStorage
> {
  if (input.asyncJob === true) {
    return trackQueuedGenerationRequest(input, startAsyncGenerateExam(userId, input))
  }
  return trackDirectGeneration(input, executeGenerateExam(userId, input, aiService))
}

function startAsyncGenerateExam(
  userId: string,
  input: GenerateExamInput
): Effect.Effect<
  GenerateExamResult,
  ApiDatabaseError | CurriculumReadError,
  DbClient | SqlClient | CurriculumService | ObjectStorage
> {
  return Effect.gen(function*() {
    const prepared = yield* prepareGenerateContext(userId, input)
    if (prepared._tag === "err") {
      return prepared.result
    }

    const { examId, now, promptTopics, title, totalSoal } = prepared
    const db = yield* DbClient
    const sourceMode = input.sourceMode ?? "default"
    const effectivePdfUploadId = sourceMode === "default" ? undefined : input.pdfUploadId

    const subjectFields = examSubjectInsertFields(sourceMode, input)

    yield* runDb(
      db.insert(exams).values({
        id: examId,
        userId,
        title,
        ...subjectFields,
        grade: input.grade,
        difficulty: input.difficulty,
        topics: [...promptTopics],
        reviewMode: input.reviewMode,
        status: "draft",
        examType: prepared.examType,
        classContext: input.classContext ?? null,
        sourceMode,
        pdfUploadId: effectivePdfUploadId ?? null,
        freeTopic: input.freeTopic?.trim() ?? null,
        createdAt: now,
        updatedAt: now
      })
    )

    const jobId = yield* createGenerationJob(examId, totalSoal, { ...input, userId })
    return {
      _tag: "accepted",
      status: 202,
      body: { examId, jobId }
    }
  })
}

export function executeGenerateExam(
  userId: string,
  input: GenerateExamInput,
  aiService: AiService,
  opts?: { examId: string; lease: GenerationLease }
): Effect.Effect<
  GenerateExamResult,
  AiGenerationError | ApiDatabaseError | CurriculumReadError,
  DbClient | SqlClient | CurriculumService | ObjectStorage
> {
  return Effect.gen(function*() {
    const handlerT0 = Date.now()
    const prepared = yield* prepareGenerateContext(userId, input)
    if (prepared._tag === "err") {
      return prepared.result
    }

    const {
      composition,
      curriculumText,
      effectivePdfUploadId,
      examId,
      examType,
      now,
      pdfBytes,
      promptTopics,
      sourceMode,
      title,
      totalSoal
    } = prepared

    const resolvedExamId = opts?.examId ?? examId

    const subjectLabel = resolveInputSubjectLabel(input)
    const validateLatex = shouldValidateLatexForGenerate({
      sourceMode,
      ...(input.subject !== undefined ? { subject: input.subject } : {}),
      subjectLabel
    })
    const spec = {
      composition,
      difficultyDist: resolveDifficultyDist(examType, input.difficulty, totalSoal),
      topics: promptTopics
    }
    const plan = planGeneration(spec)
    const deadline = handlerT0 + generationBudgetMs()

    const generated = yield* Effect.either(
      generateQuestions({
        aiService,
        prompt: {
          examType,
          difficulty: input.difficulty,
          ...(input.subject !== undefined ? { examSubject: input.subject } : {}),
          subjectLabel,
          grade: input.grade,
          topics: [...promptTopics],
          totalSoal,
          composition,
          curriculumText,
          sourceMode,
          pdfAttached: pdfBytes !== undefined,
          classContext: input.classContext,
          exampleQuestions: input.exampleQuestions
        },
        parts: splitGenerationPlan(plan, {
          enabled: process.env["AI_PARALLEL_GENERATION"] === "1",
          pdfAttached: pdfBytes !== undefined
        }),
        pdfBytes,
        figures: supportsFigures(input.subject, subjectLabel),
        validateLatex,
        deadline
      })
    )
    if (Either.isLeft(generated)) {
      const err = generated.left
      logAiEvent("api.ai.generate", "warn", {
        path: "/api/ai/generate",
        message: String((err as { cause?: unknown }).cause)
      })
      return { _tag: "ai_error", message: String((err as { cause?: unknown }).cause) }
    }

    const sheet = sheetQuestions(generated.right, plan, {
      examId: resolvedExamId,
      createdAt: now,
      reviewMode: input.reviewMode,
      validateLatex,
      topics: promptTopics
    })
    const findings = checkSheetQuality(sheet, { ...spec, chosenDifficulty: input.difficulty })
    const keyFindings = yield* withinDeadline(
      checkAnswerKeys(
        aiService,
        { subject: subjectLabel, grade: input.grade, material: curriculumText },
        sheet,
        input.answerKeyCheck ?? "off"
      ),
      deadline
    ).pipe(Effect.orElseSucceed((): SheetFindings => new Map()))
    for (const [number, found] of keyFindings) findings.set(number, [...(findings.get(number) ?? []), ...found])
    const scores = qualityScores(findings, totalSoal)
    yield* Effect.forEach(
      Object.entries(scores),
      ([name, score]) => Effect.annotateCurrentSpan(`quality.${name}`, score),
      { discard: true }
    ).pipe(Effect.withSpan("exam.quality"))
    logAiEvent("api.ai.generate.quality", "info", { examId: resolvedExamId, flagged: findings.size, scores })

    const insertedQuestions = sheet.map((question) =>
      citeQuestionSourcePage(applyQualityFindings(question, findings.get(question.number)), curriculumText)
    )
    const failedQuestionNumbers = plan.map((slot) => slot.number).filter((n) => !generated.right.accepted.has(n))
    const generationIncomplete = failedQuestionNumbers.length > 0
    if (generationIncomplete) {
      logAiEvent("api.ai.generate.salvage", "warn", {
        path: "/api/ai/generate",
        valid: generated.right.accepted.size,
        gaps: failedQuestionNumbers.length
      })
    }

    const db = yield* DbClient
    const writes = []
    if (opts?.examId === undefined) {
      const subjectFields = examSubjectInsertFields(sourceMode, input)
      writes.push(
        db.insert(exams).values({
          id: resolvedExamId,
          userId,
          title,
          ...subjectFields,
          grade: input.grade,
          difficulty: input.difficulty,
          topics: [...promptTopics],
          reviewMode: input.reviewMode,
          status: "draft",
          examType,
          classContext: input.classContext ?? null,
          sourceMode,
          pdfUploadId: effectivePdfUploadId ?? null,
          freeTopic: input.freeTopic?.trim() ?? null,
          createdAt: now,
          updatedAt: now
        })
      )
    }

    const questionRows = insertedQuestions.map((dbQuestion) => {
      const rowFields = questionToRow(dbQuestion)
      return {
        id: dbQuestion.id,
        examId: dbQuestion.examId,
        number: dbQuestion.number,
        text: dbQuestion.text,
        topic: dbQuestion.topic,
        difficulty: dbQuestion.difficulty,
        status: dbQuestion.status,
        validationStatus: dbQuestion.validationStatus,
        validationReason: dbQuestion.validationReason,
        createdAt: now,
        type: rowFields.type,
        optionA: rowFields.optionA,
        optionB: rowFields.optionB,
        optionC: rowFields.optionC,
        optionD: rowFields.optionD,
        correctAnswer: rowFields.correctAnswer,
        payload: rowFields.payload
      }
    })
    for (const batch of batches(db, questionRows, 17)) writes.push(db.insert(questions).values(batch))
    if (opts) {
      writes.push(
        db.update(generationJobs).set({
          status: "completed",
          questionsDone: insertedQuestions.length,
          finishedAt: new Date()
        }).where(ownsGenerationJob(opts.lease))
      )
    }
    const lease = opts
      ? db.select({ id: generationJobs.id }).from(generationJobs).where(ownsGenerationJob(opts.lease))
      : undefined
    const insertResult = yield* Effect.either(writeBatch(writes, lease))
    if (insertResult._tag === "Left") {
      const err = insertResult.left
      if (isExamSubjectEnumMismatch(err)) {
        return { _tag: "database_error", message: EXAM_SUBJECT_ENUM_MIGRATE_MESSAGE }
      }
      return {
        _tag: "database_error",
        message: err instanceof Error ? err.message : "Database error"
      }
    }

    const result = yield* fetchExamWithQuestions(resolvedExamId)
    if (!result) {
      return { _tag: "database_error", message: "Failed to retrieve generated exam" }
    }

    logAiEvent("api.ai.generate", "info", {
      path: "/api/ai/generate",
      examId: resolvedExamId,
      questionCount: insertedQuestions.length,
      durationMs: Date.now() - handlerT0
    })
    recordFunnelStage("generate", activeFunnelSink())

    return {
      _tag: "success",
      status: 201,
      body: {
        ...result,
        ...(generationIncomplete ? { generationIncomplete: true, failedQuestionNumbers } : {})
      }
    }
  })
}

type PrepareOk = {
  readonly _tag: "ok"
  readonly examId: string
  readonly title: string
  readonly promptTopics: ReadonlyArray<string>
  readonly totalSoal: number
  readonly composition: { mcqSingle: number; mcqMulti: number; trueFalse: number }
  readonly examType: ReturnType<typeof normalizeExamType>
  readonly curriculumText: string
  readonly pdfBytes: Buffer | undefined
  readonly now: Date
  readonly sourceMode: NonNullable<GenerateExamInput["sourceMode"]> | "default"
  readonly effectivePdfUploadId: string | undefined
}

type PrepareResult =
  | PrepareOk
  | { readonly _tag: "err"; readonly result: GenerateExamResult }

function prepareGenerateContext(
  userId: string,
  input: GenerateExamInput
): Effect.Effect<
  PrepareResult,
  ApiDatabaseError | CurriculumReadError,
  DbClient | SqlClient | CurriculumService | ObjectStorage
> {
  return Effect.gen(function*() {
    const sourceMode = input.sourceMode ?? "default"
    const modeError = validateGenerateExamInput(input)
    if (modeError !== null) {
      return { _tag: "err", result: { _tag: "validation_error", details: modeError } }
    }

    const examType = normalizeExamType(input.examType ?? "formatif")
    const totalSoal = input.totalSoal ?? EXAM_TYPE_PROFILE[examType].defaultTotalSoal

    if (sourceMode === "default") {
      if (input.subject === undefined || !isReadySibiPdfForGenerate(input.subject, input.grade)) {
        return {
          _tag: "err",
          result: {
            _tag: "validation_error",
            details: "Materi kurikulum untuk mata pelajaran dan kelas ini belum siap dari PDF Buku Siswa."
          }
        }
      }
    }

    const compositionResult = yield* Effect.either(
      Effect.try({
        try: () => resolveComposition(examType, totalSoal, input.composition),
        catch: (err): CompositionValidationError =>
          new CompositionValidationError({
            message: err instanceof Error ? err.message : String(err)
          })
      })
    )
    if (Either.isLeft(compositionResult)) {
      return { _tag: "err", result: { _tag: "validation_error", details: compositionResult.left.message } }
    }
    const composition = compositionResult.right

    const promptTopics = sourceMode === "pdf_guru"
      ? (input.topics.length > 0 ? [...input.topics] : [input.freeTopic?.trim() ?? ""])
      : [...input.topics]

    const effectivePdfUploadId = sourceMode === "default" ? undefined : input.pdfUploadId
    const useRag = process.env["USE_RAG"] === "1"
    const pasteCombinedExcerpts = input.includePdfImages !== true

    let curriculumText: string
    if (!useRag && sourceMode !== "pdf_guru") {
      const curriculum = yield* CurriculumService
      curriculumText = selectChosenBabText(
        yield* curriculum.getText(input.subject!, input.grade),
        promptTopics
      )
      if (sourceMode === "combine" && effectivePdfUploadId !== undefined && pasteCombinedExcerpts) {
        const pdfResult = yield* agenticSearch({
          query: promptTopics.join(" "),
          docIds: [effectivePdfUploadId],
          source: "teacher_pdf",
          ownerUserId: userId
        })
        curriculumText = appendTeacherPdfMaterial(curriculumText, pdfResult.material)
      }
    } else {
      const retrievalResult = yield* Effect.either(
        resolveRetrievalContext({
          userId,
          sourceMode,
          subject: input.subject ?? "",
          grade: input.grade,
          topics: [...promptTopics],
          freeTopic: input.freeTopic,
          pdfUploadId: effectivePdfUploadId,
          includePdfExcerpts: pasteCombinedExcerpts
        })
      )
      if (Either.isRight(retrievalResult)) {
        curriculumText = retrievalResult.right.curriculumText
      } else if (retrievalResult.left instanceof InsufficientMateriError) {
        if (effectivePdfUploadId !== undefined) {
          const owned = yield* Effect.either(requireOwnedPdfUpload(userId, effectivePdfUploadId))
          if (Either.isLeft(owned)) {
            return owned.left._tag === "PdfUploadValidationError"
              ? { _tag: "err", result: pdfUploadLoadFailureToResult(owned.left) }
              : { _tag: "err", result: { _tag: "database_error", message: "Gagal memuat PDF." } }
          }
        }
        return {
          _tag: "err",
          result: { _tag: "insufficient_materi", details: retrievalResult.left.message }
        }
      } else if (retrievalResult.left instanceof CurriculumReadError) {
        return yield* Effect.fail(retrievalResult.left)
      } else if (sourceMode !== "pdf_guru") {
        const curriculum = yield* CurriculumService
        curriculumText = selectChosenBabText(
          yield* curriculum.getText(input.subject!, input.grade),
          promptTopics
        )
      } else {
        return {
          _tag: "err",
          result: { _tag: "database_error", message: "Retrieval failed" }
        }
      }
    }

    let pdfBytes: Buffer | undefined
    if (effectivePdfUploadId !== undefined) {
      const attachPdf = input.includePdfImages === true
        || (sourceMode === "pdf_guru" && curriculumText.length < 100)
      const loadResult = yield* Effect.either(
        attachPdf
          ? Effect.map(loadReadyPdfUpload(userId, effectivePdfUploadId), (loaded) => loaded.bytes)
          : Effect.as(verifyReadyPdfUpload(userId, effectivePdfUploadId), undefined)
      )
      if (Either.isLeft(loadResult)) {
        if (loadResult.left._tag === "PdfUploadValidationError") {
          return { _tag: "err", result: pdfUploadLoadFailureToResult(loadResult.left) }
        }
        return {
          _tag: "err",
          result: { _tag: "database_error", message: "Gagal memuat PDF." }
        }
      }
      pdfBytes = loadResult.right
    }

    const title = formatExamTitle({
      subjectLabel: resolveInputSubjectLabel(input),
      grade: input.grade,
      examType,
      examDate: null,
      topics: [...promptTopics]
    })

    return {
      _tag: "ok",
      examId: crypto.randomUUID(),
      title,
      promptTopics,
      totalSoal,
      composition,
      examType,
      curriculumText,
      pdfBytes,
      now: new Date(),
      sourceMode,
      effectivePdfUploadId
    }
  })
}
