import type { questions } from "@teacher-exam/db"
import type {
  McqMultiQuestion,
  McqSingleQuestion,
  Question,
  TrueFalseQuestion,
  UpdateQuestionInput
} from "@teacher-exam/shared"
import { Match } from "effect"
import { diagramValidationReason } from "./ai-generate-mappers.js"
import { questionToRow, rowToQuestion } from "./question-mapper"
import { readSnapshot, withSnapshot } from "./question-snapshot"

type QuestionRow = typeof questions.$inferSelect

export function hasQuestionChanges(input: UpdateQuestionInput): boolean {
  return input.status !== undefined || hasContentEdit(input)
}

/** True when the update changes what the question asks or answers. */
export function hasContentEdit(input: UpdateQuestionInput): boolean {
  return input.text !== undefined ||
    ("options" in input && input.options !== undefined) ||
    ("correct" in input && input.correct !== undefined) ||
    ("statements" in input && input.statements !== undefined)
}

export function buildQuestionUpdate(row: QuestionRow, input: UpdateQuestionInput): Record<string, unknown> {
  const existingQuestion = rowToQuestion(row)
  const inputTag = "_tag" in input ? input._tag : undefined
  const effectiveTag = inputTag ?? existingQuestion._tag

  const mergedQuestion = Match.value(effectiveTag).pipe(
    Match.when("mcq_single", () => {
      const base = existingQuestion._tag === "mcq_single"
        ? existingQuestion
        : { options: { a: "", b: "", c: "", d: "" }, correct: "a" as const }
      const inputOptions = "options" in input ? input.options : undefined
      const inputCorrect = "correct" in input ? input.correct : undefined
      const merged: McqSingleQuestion = {
        ...existingQuestion,
        _tag: "mcq_single",
        options: inputOptions ?? (base as McqSingleQuestion).options,
        correct: (inputCorrect as McqSingleQuestion["correct"]) ??
          (base as McqSingleQuestion).correct,
        text: input.text ?? existingQuestion.text,
        status: input.status ?? existingQuestion.status
      }
      return merged
    }),
    Match.when("mcq_multi", () => {
      const base = existingQuestion._tag === "mcq_multi"
        ? existingQuestion
        : { options: { a: "", b: "", c: "", d: "" }, correct: [] as McqMultiQuestion["correct"] }
      const inputOptions = "options" in input ? input.options : undefined
      const inputCorrect = "correct" in input ? input.correct : undefined
      const merged: McqMultiQuestion = {
        ...existingQuestion,
        _tag: "mcq_multi",
        options: inputOptions ?? (base as McqMultiQuestion).options,
        correct: (inputCorrect as McqMultiQuestion["correct"]) ??
          (base as McqMultiQuestion).correct,
        text: input.text ?? existingQuestion.text,
        status: input.status ?? existingQuestion.status
      }
      return merged
    }),
    Match.when("true_false", () => {
      const base = existingQuestion._tag === "true_false"
        ? existingQuestion
        : { statements: [] as TrueFalseQuestion["statements"] }
      const inputStatements = "statements" in input ? input.statements : undefined
      const merged: TrueFalseQuestion = {
        ...existingQuestion,
        _tag: "true_false",
        statements: (inputStatements as TrueFalseQuestion["statements"]) ??
          (base as TrueFalseQuestion).statements,
        text: input.text ?? existingQuestion.text,
        status: input.status ?? existingQuestion.status
      }
      return merged
    }),
    Match.exhaustive
  )

  const contentEdited = contentOf(existingQuestion) !== contentOf(mergedQuestion) ||
    (existingQuestion.generationFailed === true && hasContentEdit(input))
  const { generationFailed: _generationFailed, intendedType: _intendedType, qualityFindings: _findings, ...edited } =
    mergedQuestion
  const typeCols = questionToRow(contentEdited ? edited : mergedQuestion)
  const diagramReason = diagramValidationReason(mergedQuestion, "edit")
  const updateData: Record<string, unknown> = {
    type: typeCols.type,
    optionA: typeCols.optionA,
    optionB: typeCols.optionB,
    optionC: typeCols.optionC,
    optionD: typeCols.optionD,
    correctAnswer: typeCols.correctAnswer,
    payload: contentEdited ? typeCols.payload : withSnapshot(typeCols.payload, readSnapshot(row.payload))
  }
  if (input.text !== undefined) updateData["text"] = input.text
  if (input.status !== undefined) updateData["status"] = input.status
  if (diagramReason !== null) {
    updateData["validationStatus"] = "needs_review"
    updateData["validationReason"] = diagramReason
  } else if (contentEdited && existingQuestion.validationStatus != null) {
    updateData["validationStatus"] = null
    updateData["validationReason"] = null
  }
  return updateData
}

function contentOf(question: Question): string {
  return JSON.stringify(
    question._tag === "true_false"
      ? [question._tag, question.text, question.statements.map((s) => [s.text, s.answer])]
      : [
        question._tag,
        question.text,
        question.options.a,
        question.options.b,
        question.options.c,
        question.options.d,
        question.correct
      ]
  )
}
