import { type Answer, brandQuestionId, type InvalidQuestion, type Question } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { makeMcqMulti, makeMcqSingle, makeTrueFalse } from "../../test/fixtures/exam.js"
import {
  type AnswerKeyEntry,
  calcScore,
  type CorrectionAnswer,
  correctionReducer,
  formatAnswerKey,
  invalidQuestionNumbers,
  makeInitialState,
  resolveAnswerKey
} from "../correction-state.js"

const singleKey = (correct: Answer, number = 1): AnswerKeyEntry => ({
  _tag: "mcq_single",
  number,
  correct
})
const multiKey = (correct: Array<Answer>, number = 1): AnswerKeyEntry => ({
  _tag: "mcq_multi",
  number,
  correct
})
const trueFalseKey = (answers: Array<boolean>, number = 1): AnswerKeyEntry => ({
  _tag: "true_false",
  number,
  answers
})
const single = (answer: Answer): CorrectionAnswer => ({ _tag: "mcq_single", answer })
const multi = (answers: Array<Answer>): CorrectionAnswer => ({ _tag: "mcq_multi", answers })
const trueFalse = (answers: Array<boolean | null>): CorrectionAnswer => ({ _tag: "true_false", answers })

function singleKeys(count: number, correct: Answer = "a"): Array<AnswerKeyEntry> {
  return Array.from({ length: count }, (_, i) => singleKey(correct, i + 1))
}

describe("calcScore", () => {
  it("scores 16 correct out of 25 as 64", () => {
    const key = singleKeys(25)
    const answers: Array<CorrectionAnswer | null> = [
      ...Array.from({ length: 16 }, () => single("a")),
      ...Array.from({ length: 9 }, () => single("b"))
    ]
    expect(calcScore(answers, key)).toEqual({ correct: 16, wrong: 9, score: 64, total: 25, invalidKeys: 0 })
  })

  it("scores all correct 25 as 100 and zero correct as 0", () => {
    const key = singleKeys(25)
    const allCorrect = Array.from({ length: 25 }, () => single("a"))
    const allWrong = Array.from({ length: 25 }, () => single("b"))
    expect(calcScore(allCorrect, key).score).toBe(100)
    expect(calcScore(allWrong, key).score).toBe(0)
    expect(calcScore(Array.from({ length: 25 }, () => null), key).score).toBe(0)
  })

  it("keeps 20-item results at 80 for 16 correct", () => {
    const key = singleKeys(20)
    const answers: Array<CorrectionAnswer | null> = [
      ...Array.from({ length: 16 }, () => single("a")),
      ...Array.from({ length: 4 }, () => single("b"))
    ]
    expect(calcScore(answers, key).score).toBe(80)
    expect(calcScore(Array.from({ length: 20 }, () => single("a")), key).score).toBe(100)
    expect(calcScore(Array.from({ length: 20 }, () => single("b")), key).score).toBe(0)
  })

  it("does not count unanswered questions as wrong but keeps them in the denominator", () => {
    const key = singleKeys(25)
    const answers: Array<CorrectionAnswer | null> = [
      ...Array.from({ length: 16 }, () => single("a")),
      ...Array.from({ length: 9 }, () => null)
    ]
    expect(calcScore(answers, key)).toEqual({ correct: 16, wrong: 0, score: 64, total: 25, invalidKeys: 0 })
  })

  it("grades mcq_multi as an exact set regardless of order", () => {
    const key = [multiKey(["a", "c"])]
    expect(calcScore([multi(["c", "a"])], key)).toEqual({
      correct: 1,
      wrong: 0,
      score: 100,
      total: 1,
      invalidKeys: 0
    })
  })

  it("marks a subset or superset of an mcq_multi key wrong", () => {
    const key = [multiKey(["a", "c"])]
    expect(calcScore([multi(["a"])], key)).toMatchObject({ correct: 0, wrong: 1, score: 0 })
    expect(calcScore([multi(["a", "b", "c"])], key)).toMatchObject({ correct: 0, wrong: 1, score: 0 })
    expect(calcScore([multi(["a", "c", "d"])], key)).toMatchObject({ correct: 0, wrong: 1, score: 0 })
  })

  it("grades true_false statement by statement in order", () => {
    const key = [trueFalseKey([true, false, true])]
    expect(calcScore([trueFalse([true, false, true])], key)).toEqual({
      correct: 1,
      wrong: 0,
      score: 100,
      total: 1,
      invalidKeys: 0
    })
    expect(calcScore([trueFalse([false, true, true])], key)).toMatchObject({ correct: 0, wrong: 1, score: 0 })
    expect(calcScore([trueFalse([true, false])], key)).toMatchObject({ correct: 0, wrong: 1, score: 0 })
    expect(calcScore([trueFalse([true, false, null])], key)).toMatchObject({ correct: 0, wrong: 1, score: 0 })
  })

  it("treats an all-unmarked true_false answer as unanswered", () => {
    const key = [trueFalseKey([true, false, true])]
    expect(calcScore([trueFalse([null, null, null])], key)).toEqual({
      correct: 0,
      wrong: 0,
      score: 0,
      total: 1,
      invalidKeys: 0
    })
  })

  it("excludes invalid keys from the denominator and flags them", () => {
    const key: Array<AnswerKeyEntry> = [
      singleKey("a", 1),
      { _tag: "invalid", number: 2, reason: "Kunci pilihan ganda kompleks tidak valid" },
      singleKey("b", 3)
    ]
    const answers: Array<CorrectionAnswer | null> = [single("a"), null, null]
    expect(calcScore(answers, key)).toEqual({ correct: 1, wrong: 0, score: 50, total: 2, invalidKeys: 1 })
  })
})

describe("resolveAnswerKey", () => {
  it("maps stored keys for single, multi, and true/false in question number order", () => {
    const questions: Array<Question> = [
      makeTrueFalse(3, [true, false, true], { examId: "exam-real" }),
      makeMcqSingle(1, "b", { examId: "exam-real" }),
      makeMcqMulti(2, ["a", "c"], { examId: "exam-real" })
    ]
    expect(resolveAnswerKey(questions)).toEqual([
      { _tag: "mcq_single", number: 1, correct: "b" },
      { _tag: "mcq_multi", number: 2, correct: ["a", "c"] },
      { _tag: "true_false", number: 3, answers: [true, false, true] }
    ])
  })

  it("flags malformed legacy keys instead of falling back to first letter or A", () => {
    const emptyMulti = makeMcqMulti(1, [], { examId: "exam-real" })
    const duplicateMulti = {
      ...makeMcqMulti(2, ["a", "c"], { examId: "exam-real" }),
      correct: ["a", "a"]
    } as unknown as Question
    const invalidLetterMulti = {
      ...makeMcqMulti(3, ["a", "c"], { examId: "exam-real" }),
      correct: ["a", "e"]
    } as unknown as Question
    const emptyTrueFalse = makeTrueFalse(4, [], { examId: "exam-real" })
    const nonBooleanTrueFalse = {
      ...makeTrueFalse(5, [true, false, true], { examId: "exam-real" }),
      statements: [{ text: "Pernyataan 1", answer: "B" }]
    } as unknown as Question
    const invalidSingle = {
      ...makeMcqSingle(6, "a", { examId: "exam-real" }),
      correct: "e"
    } as unknown as Question
    const oneLetterMulti = makeMcqMulti(7, ["a"], { examId: "exam-real" })
    const fourLetterMulti = {
      ...makeMcqMulti(8, ["a", "c"], { examId: "exam-real" }),
      correct: ["a", "b", "c", "d"]
    } as unknown as Question
    const twoStatementTrueFalse = makeTrueFalse(9, [true, false], { examId: "exam-real" })

    const resolved = resolveAnswerKey([
      emptyMulti,
      duplicateMulti,
      invalidLetterMulti,
      emptyTrueFalse,
      nonBooleanTrueFalse,
      invalidSingle,
      oneLetterMulti,
      fourLetterMulti,
      twoStatementTrueFalse
    ])

    expect(resolved.every((entry) => entry._tag === "invalid")).toBe(true)
    expect(invalidQuestionNumbers(resolved)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(resolved.map(formatAnswerKey)).toEqual(["", "", "", "", "", "", "", "", ""])
  })

  it("merges invalidQuestions descriptors in question number order", () => {
    const invalidQuestions: Array<InvalidQuestion> = [
      { id: brandQuestionId("q-2"), number: 2, reason: "Kunci pilihan ganda kompleks tidak valid" }
    ]
    const resolved = resolveAnswerKey(
      [
        makeMcqSingle(3, "b", { examId: "exam-real" }),
        makeMcqSingle(1, "a", { examId: "exam-real" })
      ],
      invalidQuestions
    )
    expect(resolved).toEqual([
      { _tag: "mcq_single", number: 1, correct: "a" },
      { _tag: "invalid", number: 2, reason: "Kunci pilihan ganda kompleks tidak valid" },
      { _tag: "mcq_single", number: 3, correct: "b" }
    ])
  })

  it("formats keys per question type", () => {
    expect(formatAnswerKey(singleKey("b"))).toBe("B")
    expect(formatAnswerKey(multiKey(["c", "a"]))).toBe("A, C")
    expect(formatAnswerKey(trueFalseKey([true, false, true]))).toBe("B, S, B")
  })
})

describe("correctionReducer", () => {
  it("SET_ANSWER stores a single answer at the given index", () => {
    const state = makeInitialState([singleKey("a", 1), singleKey("b", 2)])
    const next = correctionReducer(state, {
      type: "SET_ANSWER",
      questionIndex: 1,
      answer: single("b")
    })
    expect(next.currentAnswers[1]).toEqual(single("b"))
  })

  it("TOGGLE_MULTI_ANSWER adds and removes letters and clears an empty selection", () => {
    const state = makeInitialState([multiKey(["a", "c"])])
    let next = correctionReducer(state, { type: "TOGGLE_MULTI_ANSWER", questionIndex: 0, letter: "c" })
    next = correctionReducer(next, { type: "TOGGLE_MULTI_ANSWER", questionIndex: 0, letter: "a" })
    expect(next.currentAnswers[0]).toEqual(multi(["a", "c"]))
    next = correctionReducer(next, { type: "TOGGLE_MULTI_ANSWER", questionIndex: 0, letter: "a" })
    next = correctionReducer(next, { type: "TOGGLE_MULTI_ANSWER", questionIndex: 0, letter: "c" })
    expect(next.currentAnswers[0]).toBeNull()
  })

  it("SET_TRUE_FALSE_ANSWER marks statements, toggles off, and clears when all unmarked", () => {
    const state = makeInitialState([trueFalseKey([true, false, true])])
    let next = correctionReducer(state, {
      type: "SET_TRUE_FALSE_ANSWER",
      questionIndex: 0,
      statementIndex: 0,
      value: true
    })
    next = correctionReducer(next, {
      type: "SET_TRUE_FALSE_ANSWER",
      questionIndex: 0,
      statementIndex: 1,
      value: false
    })
    expect(next.currentAnswers[0]).toEqual(trueFalse([true, false, null]))
    next = correctionReducer(next, {
      type: "SET_TRUE_FALSE_ANSWER",
      questionIndex: 0,
      statementIndex: 1,
      value: false
    })
    expect(next.currentAnswers[0]).toEqual(trueFalse([true, null, null]))
    next = correctionReducer(next, {
      type: "SET_TRUE_FALSE_ANSWER",
      questionIndex: 0,
      statementIndex: 0,
      value: true
    })
    expect(next.currentAnswers[0]).toBeNull()
  })

  it("NEXT_STUDENT appends a scored rekap row and resets the sheet", () => {
    let state = makeInitialState(singleKeys(4))
    state = correctionReducer(state, { type: "SET_STUDENT_NAME", name: "Budi" })
    state = correctionReducer(state, { type: "SET_ANSWER", questionIndex: 0, answer: single("a") })
    state = correctionReducer(state, { type: "NEXT_STUDENT" })
    expect(state.rekapList).toHaveLength(1)
    expect(state.rekapList[0]?.name).toBe("Budi")
    expect(state.rekapList[0]?.correct).toBe(1)
    expect(state.rekapList[0]?.score).toBe(25)
    expect(state.studentNumber).toBe(2)
    expect(state.currentAnswers.every((a) => a === null)).toBe(true)
  })

  it("NEXT_STUDENT falls back to a default name when blank", () => {
    let state = makeInitialState(singleKeys(4))
    state = correctionReducer(state, { type: "NEXT_STUDENT" })
    expect(state.rekapList[0]?.name).toBe("Murid 1")
  })

  it("RESET clears the current sheet without dropping rekap history", () => {
    let state = makeInitialState(singleKeys(4))
    state = correctionReducer(state, { type: "SET_ANSWER", questionIndex: 0, answer: single("a") })
    state = correctionReducer(state, { type: "NEXT_STUDENT" })
    state = correctionReducer(state, { type: "SET_ANSWER", questionIndex: 0, answer: single("b") })
    state = correctionReducer(state, { type: "RESET" })
    expect(state.rekapList).toHaveLength(1)
    expect(state.currentAnswers.every((a) => a === null)).toBe(true)
  })

  it("preserves existing rekap records when another student is added", () => {
    let state = makeInitialState(singleKeys(25))
    for (let i = 0; i < 16; i++) {
      state = correctionReducer(state, { type: "SET_ANSWER", questionIndex: i, answer: single("a") })
    }
    state = correctionReducer(state, { type: "NEXT_STUDENT" })
    for (let i = 0; i < 25; i++) {
      state = correctionReducer(state, { type: "SET_ANSWER", questionIndex: i, answer: single("a") })
    }
    state = correctionReducer(state, { type: "NEXT_STUDENT" })
    expect(state.rekapList).toHaveLength(2)
    expect(state.rekapList[0]?.score).toBe(64)
    expect(state.rekapList[1]?.score).toBe(100)
  })
})
