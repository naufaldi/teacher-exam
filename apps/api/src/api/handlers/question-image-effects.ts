import { exams, questions } from "@teacher-exam/db"
import {
  type Question,
  rasterBytesLookValid,
  sanitizeStimulusSvg,
  SetSoalImageInputSchema,
  type SoalImage,
  UploadSoalImageInputSchema
} from "@teacher-exam/shared"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { traceOperation } from "../../lib/ai-tracing"
import { isAiTimeout } from "../../lib/effect-ai/errors"
import { AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import { requireOwnedQuestion } from "../../lib/exams-query"
import { detectGptImageMediaType, stimulusSvgPrompt } from "../../lib/gpt-image"
import { questionToRow, rowToQuestion } from "../../lib/question-mapper"
import { runDb } from "../lib/db-effect"
import { aiError, invalidInput } from "../lib/exam-errors"
import { writeOne } from "../lib/route-kit"
import { decodeOrFail422 } from "../lib/validate-payload"
import { AiClient } from "../services/ai"
import { DbClient } from "../services/db"
import { SoalImageModel } from "../services/soal-image-model"
import { questionsChanged } from "./discussion-effects"

/** Writes columns of one question and touches its exam. */
export function writeQuestion(
  row: typeof questions.$inferSelect,
  columns: Record<string, unknown>,
  contentChanged = true
) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const updated = yield* writeOne(
      db.update(questions).set(columns).where(eq(questions.id, row.id)).returning(),
      "Question disappeared"
    )
    yield* runDb(
      db.update(exams).set(contentChanged ? questionsChanged() : { updatedAt: new Date() })
        .where(eq(exams.id, row.examId))
    )
    return updated
  })
}

function writeImage(row: typeof questions.$inferSelect, question: Question, image: SoalImage | null) {
  const { payload } = questionToRow({ ...question, image })
  return Effect.map(writeQuestion(row, { payload }, false), (updated) => rowToQuestion(updated))
}

export function setQuestionImageEffect(id: string, payload: unknown) {
  return Effect.gen(function*() {
    const { route } = yield* decodeOrFail422(SetSoalImageInputSchema, payload)
    const { row } = yield* requireOwnedQuestion(id)
    const question = rowToQuestion(row)
    const image = yield* route === "svg"
      ? traceOperation("question.image", drawSvgImage(question.text))
      : drawModelImage(question.text)
    return yield* writeImage(row, question, image)
  })
}

function drawSvgImage(questionText: string) {
  return Effect.gen(function*() {
    const ai = yield* AiClient
    const failed = aiError("SVG image failed")
    if (ai.generatePlainText === undefined) return yield* failed
    const raw = yield* ai.generatePlainText({
      system: "You draw exam stimulus pictures as SVG.",
      user: stimulusSvgPrompt(questionText)
    }).pipe(Effect.catchAll((error) => isAiTimeout(error) ? aiError(AI_TIMEOUT_MESSAGE) : failed))
    const svg = sanitizeStimulusSvg(raw)
    if (svg === null) return yield* failed
    const image: SoalImage = { source: "svg", svg }
    return image
  })
}

function drawModelImage(questionText: string) {
  return Effect.gen(function*() {
    const model = yield* SoalImageModel
    const stem = questionText.replace(/\s+/g, " ").trim().slice(0, 500)
    const { dataBase64 } = yield* model.generateImage(
      `Simple grayscale illustration for an Indonesian primary-school exam. No text. Scene: ${stem}`
    )
    const mediaType = detectGptImageMediaType(dataBase64)
    if (mediaType === null) return yield* aiError("Image model returned no image")
    const image: SoalImage = { source: "generated", mediaType, dataBase64 }
    return image
  })
}

function replaceImage(id: string, image: SoalImage | null) {
  return Effect.gen(function*() {
    const { row } = yield* requireOwnedQuestion(id)
    return yield* writeImage(row, rowToQuestion(row), image)
  })
}

export function uploadQuestionImageEffect(id: string, payload: unknown) {
  return Effect.gen(function*() {
    const { dataBase64, mediaType } = yield* decodeOrFail422(UploadSoalImageInputSchema, payload)
    if (!rasterBytesLookValid(mediaType, dataBase64)) {
      return yield* invalidInput("Image bytes do not match the declared type")
    }
    return yield* replaceImage(id, { source: "upload", mediaType, dataBase64 })
  })
}

export function removeQuestionImageEffect(id: string) {
  return replaceImage(id, null)
}
