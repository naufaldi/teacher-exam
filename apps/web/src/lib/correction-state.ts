import type { Answer, InvalidQuestion, Question } from "@teacher-exam/shared"
import { Match } from "effect"
import type { Dispatch } from "react"
import { matchQuestion } from "./question-render.js"

export type CorrectionAnswer =
  | { _tag: "mcq_single"; answer: Answer }
  | { _tag: "mcq_multi"; answers: Array<Answer> }
  | { _tag: "true_false"; answers: Array<boolean | null> }

export type AnswerKeyEntry =
  | { _tag: "mcq_single"; number: number; correct: Answer }
  | { _tag: "mcq_multi"; number: number; correct: Array<Answer> }
  | { _tag: "true_false"; number: number; answers: Array<boolean> }
  | { _tag: "invalid"; number: number; reason: string }

export type StudentResult = {
  studentNumber: number
  name: string
  answers: Array<CorrectionAnswer | null>
  correct: number
  wrong: number
  score: number
}

export type CorrectionState = {
  answerKey: Array<AnswerKeyEntry>
  currentAnswers: Array<CorrectionAnswer | null>
  studentName: string
  studentNumber: number
  activeIndex: number
  rekapList: Array<StudentResult>
}

export type CorrectionAction =
  | { type: "SET_ANSWER"; questionIndex: number; answer: CorrectionAnswer | null }
  | { type: "TOGGLE_MULTI_ANSWER"; questionIndex: number; letter: Answer }
  | { type: "SET_TRUE_FALSE_ANSWER"; questionIndex: number; statementIndex: number; value: boolean }
  | { type: "SET_STUDENT_NAME"; name: string }
  | { type: "SET_ACTIVE_INDEX"; index: number }
  | { type: "NEXT_STUDENT" }
  | { type: "RESET" }

export type ScoreSummary = {
  correct: number
  wrong: number
  score: number
  total: number
  invalidKeys: number
}

function isAnswerLetter(value: unknown): value is Answer {
  return value === "a" || value === "b" || value === "c" || value === "d"
}

export function resolveAnswerKey(
  questions: ReadonlyArray<Question>,
  invalidQuestions: ReadonlyArray<InvalidQuestion> = []
): Array<AnswerKeyEntry> {
  const validEntries = [...questions]
    .sort((a, b) => a.number - b.number)
    .map((q) =>
      matchQuestion<AnswerKeyEntry>(q, {
        mcq_single: (x) =>
          isAnswerLetter(x.correct) ?
            { _tag: "mcq_single", number: x.number, correct: x.correct } :
            { _tag: "invalid", number: x.number, reason: "Kunci pilihan ganda tunggal tidak valid" },
        mcq_multi: (x) => {
          const correct: Array<unknown> = Array.isArray(x.correct) ? x.correct : []
          const valid = correct.length >= 2 &&
            correct.length <= 3 &&
            correct.every(isAnswerLetter) &&
            new Set(correct).size === correct.length
          return valid ?
            { _tag: "mcq_multi", number: x.number, correct: [...correct] as Array<Answer> } :
            { _tag: "invalid", number: x.number, reason: "Kunci pilihan ganda kompleks tidak valid" }
        },
        true_false: (x) => {
          const statements = Array.isArray(x.statements) ? x.statements : []
          const valid = statements.length >= 3 &&
            statements.length <= 4 &&
            statements.every((statement) => {
              if (statement === null || typeof statement !== "object") return false
              const record = statement as unknown as Record<string, unknown>
              return typeof record["text"] === "string" &&
                record["text"].length > 0 &&
                typeof record["answer"] === "boolean"
            })
          return valid ?
            {
              _tag: "true_false",
              number: x.number,
              answers: statements.map((statement) => statement.answer)
            } :
            { _tag: "invalid", number: x.number, reason: "Kunci benar/salah tidak valid" }
        }
      })
    )
  const invalidEntries = invalidQuestions.map((q): AnswerKeyEntry => ({
    _tag: "invalid",
    number: q.number,
    reason: q.reason
  }))
  return [...validEntries, ...invalidEntries].sort((a, b) => a.number - b.number)
}

export function invalidQuestionNumbers(answerKey: Array<AnswerKeyEntry>): Array<number> {
  return answerKey.flatMap((entry) => (entry._tag === "invalid" ? [entry.number] : []))
}

export function formatAnswerKey(key: AnswerKeyEntry): string {
  return Match.value(key).pipe(
    Match.tag("mcq_single", (k) => k.correct.toUpperCase()),
    Match.tag("mcq_multi", (k) => [...k.correct].sort().map((letter) => letter.toUpperCase()).join(", ")),
    Match.tag("true_false", (k) => k.answers.map((answer) => (answer ? "B" : "S")).join(", ")),
    Match.tag("invalid", () => ""),
    Match.exhaustive
  )
}

function isAnswered(answer: CorrectionAnswer): boolean {
  return Match.value(answer).pipe(
    Match.tag("mcq_single", () => true),
    Match.tag("mcq_multi", (a) => a.answers.length > 0),
    Match.tag("true_false", (a) => a.answers.some((value) => value !== null)),
    Match.exhaustive
  )
}

function isCorrectAnswer(answer: CorrectionAnswer, key: AnswerKeyEntry): boolean {
  return Match.value(answer).pipe(
    Match.tag("mcq_single", (a) =>
      Match.value(key).pipe(
        Match.tag("mcq_single", (k) => a.answer === k.correct),
        Match.tag("mcq_multi", () => false),
        Match.tag("true_false", () => false),
        Match.tag("invalid", () => false),
        Match.exhaustive
      )),
    Match.tag("mcq_multi", (a) =>
      Match.value(key).pipe(
        Match.tag("mcq_single", () => false),
        Match.tag("mcq_multi", (k) => {
          const sortedAnswer = [...a.answers].sort()
          const sortedKey = [...k.correct].sort()
          return sortedAnswer.length === sortedKey.length &&
            sortedAnswer.every((letter, index) => letter === sortedKey[index])
        }),
        Match.tag("true_false", () => false),
        Match.tag("invalid", () => false),
        Match.exhaustive
      )),
    Match.tag("true_false", (a) =>
      Match.value(key).pipe(
        Match.tag("mcq_single", () => false),
        Match.tag("mcq_multi", () => false),
        Match.tag("true_false", (k) =>
          a.answers.length === k.answers.length &&
          a.answers.every((value, index) => value === k.answers[index])),
        Match.tag("invalid", () => false),
        Match.exhaustive
      )),
    Match.exhaustive
  )
}

export type AnswerVerdict = "invalid" | "unanswered" | "correct" | "wrong"

function gradeValidAnswer(answer: CorrectionAnswer | null, key: AnswerKeyEntry): AnswerVerdict {
  if (answer == null || !isAnswered(answer)) return "unanswered"
  return isCorrectAnswer(answer, key) ? "correct" : "wrong"
}

export function gradeAnswer(answer: CorrectionAnswer | null, key: AnswerKeyEntry): AnswerVerdict {
  return Match.value(key).pipe(
    Match.tag("invalid", () => "invalid" as const),
    Match.tag("mcq_single", () => gradeValidAnswer(answer, key)),
    Match.tag("mcq_multi", () => gradeValidAnswer(answer, key)),
    Match.tag("true_false", () => gradeValidAnswer(answer, key)),
    Match.exhaustive
  )
}

export function calcScore(
  answers: Array<CorrectionAnswer | null>,
  answerKey: Array<AnswerKeyEntry>
): ScoreSummary {
  let correct = 0
  let wrong = 0
  let total = 0
  let invalidKeys = 0
  for (let i = 0; i < answerKey.length; i++) {
    const key = answerKey[i]
    if (key == null) continue
    const verdict = gradeAnswer(answers[i] ?? null, key)
    if (verdict === "invalid") {
      invalidKeys++
      continue
    }
    total++
    if (verdict === "correct") {
      correct++
    } else if (verdict === "wrong") {
      wrong++
    }
  }
  const score = total > 0 ? Math.round((correct / total) * 100) : 0
  return { correct, wrong, score, total, invalidKeys }
}

export function makeInitialState(answerKey: Array<AnswerKeyEntry>): CorrectionState {
  return {
    answerKey,
    currentAnswers: Array<CorrectionAnswer | null>(answerKey.length).fill(null),
    studentName: "",
    studentNumber: 1,
    activeIndex: 0,
    rekapList: []
  }
}

export function correctionReducer(state: CorrectionState, action: CorrectionAction): CorrectionState {
  switch (action.type) {
    case "SET_ANSWER": {
      const next = [...state.currentAnswers]
      next[action.questionIndex] = action.answer
      return { ...state, currentAnswers: next }
    }
    case "TOGGLE_MULTI_ANSWER": {
      const current = state.currentAnswers[action.questionIndex]
      const existing = current?._tag === "mcq_multi" ? current.answers : []
      const nextLetters = existing.includes(action.letter) ?
        existing.filter((letter) => letter !== action.letter) :
        [...existing, action.letter].sort()
      const next = [...state.currentAnswers]
      next[action.questionIndex] = nextLetters.length > 0 ?
        { _tag: "mcq_multi", answers: nextLetters } :
        null
      return { ...state, currentAnswers: next }
    }
    case "SET_TRUE_FALSE_ANSWER": {
      const key = state.answerKey[action.questionIndex]
      if (key?._tag !== "true_false") return state
      const current = state.currentAnswers[action.questionIndex]
      const existing = current?._tag === "true_false" ? current.answers : []
      const nextAnswers: Array<boolean | null> = Array.from(
        { length: key.answers.length },
        (_, index) => existing[index] ?? null
      )
      nextAnswers[action.statementIndex] = nextAnswers[action.statementIndex] === action.value ?
        null :
        action.value
      const next = [...state.currentAnswers]
      next[action.questionIndex] = nextAnswers.some((value) => value !== null) ?
        { _tag: "true_false", answers: nextAnswers } :
        null
      return { ...state, currentAnswers: next }
    }
    case "SET_STUDENT_NAME":
      return { ...state, studentName: action.name }
    case "SET_ACTIVE_INDEX":
      return { ...state, activeIndex: action.index }
    case "NEXT_STUDENT": {
      const { correct, score, wrong } = calcScore(state.currentAnswers, state.answerKey)
      const result: StudentResult = {
        studentNumber: state.studentNumber,
        name: state.studentName.trim() || `Murid ${state.studentNumber}`,
        answers: [...state.currentAnswers],
        correct,
        wrong,
        score
      }
      return {
        ...state,
        currentAnswers: Array<CorrectionAnswer | null>(state.answerKey.length).fill(null),
        studentName: "",
        studentNumber: state.studentNumber + 1,
        activeIndex: 0,
        rekapList: [...state.rekapList, result]
      }
    }
    case "RESET":
      return {
        ...state,
        currentAnswers: Array<CorrectionAnswer | null>(state.answerKey.length).fill(null),
        studentName: "",
        activeIndex: 0
      }
    default:
      return state
  }
}

export function dispatchSelectAnswer(
  dispatch: Dispatch<CorrectionAction>,
  questionIndex: number,
  answer: CorrectionAnswer,
  activeIndex: number,
  totalQuestions: number
) {
  dispatch({ type: "SET_ANSWER", questionIndex, answer })
  if (activeIndex < totalQuestions - 1) {
    dispatch({ type: "SET_ACTIVE_INDEX", index: activeIndex + 1 })
  }
}
