import type { SqlClient } from "@effect/sql/SqlClient"
import { exams, generationJobs, questions } from "@teacher-exam/db"
import { formatExamTitle, normalizeExamType, validateGenerateExamInput } from "@teacher-exam/shared"
import type { GenerateExamInput, Question } from "@teacher-exam/shared"
import { recordFunnelStage } from "@teacher-exam/shared/funnel"
import { Effect, Either } from "effect"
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
import { convertGeneratedToQuestion, makePlaceholderQuestion, resolveInputSubjectLabel } from "./ai-generate-mappers"
import { logAiEvent } from "./ai-log"
import { traceScores } from "./ai-tracing"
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
import { InsufficientMateriError, resolveRetrievalContext } from "./retrieval/retrieval-service"
import { activeFunnelSink } from "./sentry"
import { supportsFigures } from "./should-validate-latex.js"
import { citeQuestionSourcePage } from "./source-page"

export type GenerateExamResult =
  | { readonly _tag: "success"; readonly body: Record<string, unknown>; readonly status: 201 }
  | { readonly _tag: "accepted"; readonly body: { examId: string; jobId: string }; readonly status: 202 }
  | { readonly _tag: "ai_error"; readonly message: string }
  | { readonly _tag: "database_error"; readonly message: string }
  | { readonly _tag: "validation_error"; readonly details: string }
  | { readonly _tag: "conflict_error"; readonly details: string }
  | { readonly _tag: "insufficient_materi"; readonly details: string }

type GenerateEffect = Effect.Effect<
  GenerateExamResult,
  AiGenerationError | ApiDatabaseError | CurriculumReadError,
  DbClient | SqlClient | CurriculumService | ObjectStorage
>

const invalid = (details: string) => Either.left<GenerateExamResult>({ _tag: "validation_error", details })
const databaseFailure = (message: string): GenerateExamResult => ({ _tag: "database_error", message })

function pdfFailure(
  err: { _tag: "PdfUploadValidationError"; status: number; message: string } | {
    _tag: "ApiDatabaseError" | "ObjectStorageError"
  }
): Either.Either<never, GenerateExamResult> {
  if (err._tag !== "PdfUploadValidationError") return Either.left(databaseFailure("Gagal memuat PDF."))
  return Either.left({ _tag: err.status === 409 ? "conflict_error" : "validation_error", details: err.message })
}

/** Validates a request and resolves its material; `row` is the exam both the direct and queued paths insert. */
function prepareGenerateContext(userId: string, input: GenerateExamInput) {
  return Effect.gen(function*() {
    const sourceMode = input.sourceMode ?? "default"
    const modeError = validateGenerateExamInput(input)
    if (modeError !== null) return invalid(modeError)

    const examType = normalizeExamType(input.examType ?? "formatif")
    const totalSoal = input.totalSoal ?? EXAM_TYPE_PROFILE[examType].defaultTotalSoal

    if (
      sourceMode === "default" &&
      (input.subject === undefined || !isReadySibiPdfForGenerate(input.subject, input.grade))
    ) {
      return invalid("Materi kurikulum untuk mata pelajaran dan kelas ini belum siap dari PDF Buku Siswa.")
    }

    const composition = Either.try({
      try: () => resolveComposition(examType, totalSoal, input.composition),
      catch: (err) => err instanceof Error ? err.message : String(err)
    })
    if (Either.isLeft(composition)) return invalid(composition.left)

    const fromPdf = sourceMode === "pdf_guru"
    const topics = fromPdf && input.topics.length === 0 ? [input.freeTopic?.trim() ?? ""] : [...input.topics]
    const pdfUploadId = sourceMode === "default" ? undefined : input.pdfUploadId

    let curriculumText: string
    const retrieval = yield* Effect.either(
      resolveRetrievalContext({
        userId,
        sourceMode,
        subject: input.subject ?? "",
        grade: input.grade,
        topics: [...topics],
        freeTopic: input.freeTopic,
        pdfUploadId,
        includePdfExcerpts: input.includePdfImages !== true,
        questionCount: totalSoal
      })
    )
    if (Either.isRight(retrieval)) {
      curriculumText = retrieval.right.curriculumText
    } else if (retrieval.left instanceof InsufficientMateriError) {
      if (pdfUploadId !== undefined) {
        const owned = yield* Effect.either(requireOwnedPdfUpload(userId, pdfUploadId))
        if (Either.isLeft(owned)) return pdfFailure(owned.left)
      }
      return Either.left<GenerateExamResult>({ _tag: "insufficient_materi", details: retrieval.left.message })
    } else if (retrieval.left instanceof CurriculumReadError) {
      return yield* Effect.fail(retrieval.left)
    } else if (!fromPdf) {
      const curriculum = yield* CurriculumService
      curriculumText = selectChosenBabText(yield* curriculum.getText(input.subject!, input.grade), topics)
    } else {
      return Either.left(databaseFailure("Retrieval failed"))
    }

    let pdfBytes: Buffer | undefined
    if (pdfUploadId !== undefined) {
      const attachPdf = input.includePdfImages === true || (fromPdf && curriculumText.length < 100)
      const loaded = yield* Effect.either(
        attachPdf
          ? Effect.map(loadReadyPdfUpload(userId, pdfUploadId), (file) => file.bytes)
          : Effect.as(verifyReadyPdfUpload(userId, pdfUploadId), undefined)
      )
      if (Either.isLeft(loaded)) return pdfFailure(loaded.left)
      pdfBytes = loaded.right
    }

    const subjectLabel = resolveInputSubjectLabel(input)
    const now = new Date()
    const row = {
      id: crypto.randomUUID() as string,
      userId,
      title: formatExamTitle({ subjectLabel, grade: input.grade, examType, examDate: null, topics: [...topics] }),
      subject: fromPdf ? null : input.subject ?? null,
      subjectLabel: fromPdf ? input.subjectLabel?.trim() ?? null : null,
      grade: input.grade,
      difficulty: input.difficulty,
      topics,
      reviewMode: input.reviewMode,
      status: "draft" as const,
      examType,
      classContext: input.classContext ?? null,
      sourceMode,
      pdfUploadId: pdfUploadId ?? null,
      freeTopic: input.freeTopic?.trim() ?? null,
      createdAt: now,
      updatedAt: now
    }
    return Either.right({ row, subjectLabel, totalSoal, composition: composition.right, curriculumText, pdfBytes })
  })
}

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
  const { createdAt, examId } = meta
  return plan.map(({ difficulty, number, topic, type }) => {
    const accepted = sheet.accepted.get(number)
    if (accepted === undefined) {
      const reason = sheet.failures.get(number) ?? "Soal tidak ada dalam output AI."
      return { ...makePlaceholderQuestion(examId, number, createdAt, reason), intendedType: type, topic, difficulty }
    }
    const stored = meta.validateLatex ? normalizeGeneratedQuestionLatexFields(accepted.question) : accepted.question
    return convertGeneratedToQuestion(
      attachTopicDiagram(stored, meta.topics),
      {
        id: crypto.randomUUID(),
        examId,
        number,
        status: meta.reviewMode === "fast" ? "accepted" : "pending",
        createdAt
      },
      accepted.latex
    )
  })
}

export function generateExam(userId: string, input: GenerateExamInput, aiService: AiService): GenerateEffect {
  if (input.asyncJob === true) return trackQueuedGenerationRequest(input, startAsyncGenerateExam(userId, input))
  return trackDirectGeneration(input, executeGenerateExam(userId, input, aiService))
}

function startAsyncGenerateExam(userId: string, input: GenerateExamInput): GenerateEffect {
  return Effect.gen(function*() {
    const prepared = yield* prepareGenerateContext(userId, input)
    if (Either.isLeft(prepared)) return prepared.left
    const { row, totalSoal } = prepared.right
    const db = yield* DbClient
    yield* runDb(db.insert(exams).values(row))
    const jobId = yield* createGenerationJob(row.id, totalSoal, { ...input, userId })
    return { _tag: "accepted", status: 202, body: { examId: row.id, jobId } }
  })
}

export function executeGenerateExam(
  userId: string,
  input: GenerateExamInput,
  aiService: AiService,
  opts?: { examId: string; lease: GenerationLease }
): GenerateEffect {
  return Effect.gen(function*() {
    const handlerT0 = Date.now()
    const prepared = yield* prepareGenerateContext(userId, input)
    if (Either.isLeft(prepared)) return prepared.left
    const { composition, curriculumText, pdfBytes, row, subjectLabel, totalSoal } = prepared.right
    const { createdAt, difficulty, examType, grade, reviewMode, sourceMode, topics } = row

    const examId = opts?.examId ?? row.id
    const isMath = supportsFigures(input.subject, subjectLabel)
    const pdfAttached = pdfBytes !== undefined
    const spec = { composition, difficultyDist: resolveDifficultyDist(examType, difficulty, totalSoal), topics }
    const plan = planGeneration(spec)
    const deadline = handlerT0 + generationBudgetMs()

    const generated = yield* Effect.either(
      generateQuestions({
        aiService,
        prompt: {
          examType,
          difficulty,
          examSubject: input.subject,
          subjectLabel,
          grade,
          topics: [...topics],
          totalSoal,
          composition,
          curriculumText,
          sourceMode,
          pdfAttached,
          classContext: input.classContext,
          exampleQuestions: input.exampleQuestions
        },
        parts: splitGenerationPlan(plan, { enabled: process.env["AI_PARALLEL_GENERATION"] === "1", pdfAttached }),
        pdfBytes,
        figures: isMath,
        validateLatex: isMath,
        deadline
      })
    )
    if (Either.isLeft(generated)) {
      const message = String(generated.left.cause)
      logAiEvent("api.ai.generate", "warn", { path: "/api/ai/generate", message })
      return { _tag: "ai_error", message }
    }

    const sheet = sheetQuestions(generated.right, plan, {
      examId,
      createdAt,
      reviewMode,
      validateLatex: isMath,
      topics
    })
    const findings = checkSheetQuality(sheet, { ...spec, chosenDifficulty: difficulty })
    let keysChecked = false
    const keyFindings = yield* withinDeadline(
      checkAnswerKeys(
        aiService,
        { subject: subjectLabel, grade, material: curriculumText },
        sheet,
        input.answerKeyCheck ?? "off",
        () => {
          keysChecked = true
        }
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
    const { answer_key_mismatch: keyScore, ...sheetScores } = scores
    yield* traceScores("quality", keysChecked ? { ...sheetScores, answer_key_mismatch: keyScore } : sheetScores)
    logAiEvent("api.ai.generate.quality", "info", { examId, flagged: findings.size, scores })

    const questionRows = sheet.map((question) => {
      const cited = citeQuestionSourcePage(
        applyQualityFindings(question, findings.get(question.number)),
        curriculumText
      )
      const { id, number, status, text, topic, validationReason, validationStatus } = cited
      return {
        id,
        examId: cited.examId,
        number,
        text,
        topic,
        difficulty: cited.difficulty,
        status,
        validationStatus,
        validationReason,
        createdAt,
        ...questionToRow(cited)
      }
    })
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
    if (opts?.examId === undefined) writes.push(db.insert(exams).values(row))
    for (const batch of batches(db, questionRows, 17)) writes.push(db.insert(questions).values(batch))
    if (opts) {
      writes.push(
        db.update(generationJobs).set({
          status: "completed",
          questionsDone: questionRows.length,
          finishedAt: new Date()
        }).where(ownsGenerationJob(opts.lease))
      )
    }
    const lease = opts
      ? db.select({ id: generationJobs.id }).from(generationJobs).where(ownsGenerationJob(opts.lease))
      : undefined
    const inserted = yield* Effect.either(writeBatch(writes, lease))
    if (Either.isLeft(inserted)) {
      const err = inserted.left
      if (isExamSubjectEnumMismatch(err)) return databaseFailure(EXAM_SUBJECT_ENUM_MIGRATE_MESSAGE)
      return databaseFailure(err instanceof Error ? err.message : "Database error")
    }

    const result = yield* fetchExamWithQuestions(examId)
    if (!result) return databaseFailure("Failed to retrieve generated exam")

    logAiEvent("api.ai.generate", "info", {
      path: "/api/ai/generate",
      examId,
      questionCount: questionRows.length,
      durationMs: Date.now() - handlerT0
    })
    recordFunnelStage("generate", activeFunnelSink())

    return {
      _tag: "success",
      status: 201,
      body: { ...result, ...(generationIncomplete ? { generationIncomplete: true, failedQuestionNumbers } : {}) }
    }
  })
}
