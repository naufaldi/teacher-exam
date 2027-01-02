import { type Answer, brandQuestionId, type Question } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { makeMcqMulti, makeMcqSingle, makeTrueFalse } from "../../test/fixtures/exam.js"
import {
  type AnswerKeyEntry,
  calcScore,
  type CorrectionAction,
  type CorrectionAnswer,
  correctionReducer,
  formatAnswerKey,
  invalidQuestionNumbers,
  makeInitialState,
  resolveAnswerKey
} from "../correction-state.js"

const singleKey = (correct: Answer, number = 1): AnswerKeyEntry => ({ _tag: "mcq_single", number, correct })
const multiKey = (correct: Array<Answer>, number = 1): AnswerKeyEntry => ({ _tag: "mcq_multi", number, correct })
const tfKey: AnswerKeyEntry = { _tag: "true_false", number: 1, answers: [true, false, true] }
const single = (answer: Answer): CorrectionAnswer => ({ _tag: "mcq_single", answer })
const multi = (...answers: Array<Answer>): CorrectionAnswer => ({ _tag: "mcq_multi", answers })
const tf = (...answers: Array<boolean | null>): CorrectionAnswer => ({ _tag: "true_false", answers })
const singleKeys = (count: number) => Array.from({ length: count }, (_, i) => singleKey("a", i + 1))
const sheet = (total: number, correct: number, rest: CorrectionAnswer | null) =>
  Array.from({ length: total }, (_, i) => (i < correct ? single("a") : rest))
const reason = "Kunci pilihan ganda kompleks tidak valid"
const invalidKey: AnswerKeyEntry = { _tag: "invalid", number: 2, reason }

describe("calcScore", () => {
  it.each([
    [25, 16, single("b"), 9, 64],
    [25, 25, null, 0, 100],
    [25, 0, single("b"), 25, 0],
    [25, 0, null, 0, 0],
    [25, 16, null, 0, 64],
    [20, 16, single("b"), 4, 80],
    [20, 20, null, 0, 100],
    [20, 0, single("b"), 20, 0]
  ])("%i items with %i correct (%#) scores on a 0-100 scale", (total, correct, rest, wrong, score) => {
    expect(calcScore(sheet(total, correct, rest), singleKeys(total))).toEqual({
      correct,
      wrong,
      score,
      total,
      invalidKeys: 0
    })
  })

  const ac = multiKey(["a", "c"])
  it.each([
    [ac, multi("c", "a"), 1, 0],
    [ac, multi("a"), 0, 1],
    [ac, multi("a", "b", "c"), 0, 1],
    [ac, multi("a", "c", "d"), 0, 1],
    [tfKey, tf(true, false, true), 1, 0],
    [tfKey, tf(false, true, true), 0, 1],
    [tfKey, tf(true, false), 0, 1],
    [tfKey, tf(true, false, null), 0, 1],
    [tfKey, tf(null, null, null), 0, 0]
  ])("grades multi and true/false answers exactly (%#)", (key, answer, correct, wrong) => {
    expect(calcScore([answer], [key])).toEqual({ correct, wrong, score: correct * 100, total: 1, invalidKeys: 0 })
  })

  it("excludes invalid keys from the denominator", () => {
    expect(calcScore([single("a"), null, null], [singleKey("a", 1), invalidKey, singleKey("b", 3)])).toEqual({
      correct: 1,
      wrong: 0,
      score: 50,
      total: 2,
      invalidKeys: 1
    })
  })
})

describe("resolveAnswerKey", () => {
  it("maps stored keys and invalid descriptors in question order", () => {
    const questions = [makeTrueFalse(4, [true, false, true]), makeMcqSingle(1, "b"), makeMcqMulti(3, ["c", "a"])]
    const resolved = resolveAnswerKey(questions, [{ id: brandQuestionId("q-2"), number: 2, reason }])
    expect(resolved).toEqual([singleKey("b", 1), invalidKey, multiKey(["c", "a"], 3), { ...tfKey, number: 4 }])
    expect(resolved.map((key) => formatAnswerKey(key))).toEqual(["B", "", "A, C", "B, S, B"])
  })

  const badMulti = (correct: Array<string>) => ({ ...makeMcqMulti(1), correct })
  it.each([
    ["empty multi", badMulti([])],
    ["duplicate multi", badMulti(["a", "a"])],
    ["unknown multi letter", badMulti(["a", "e"])],
    ["one-letter multi", badMulti(["a"])],
    ["four-letter multi", badMulti(["a", "b", "c", "d"])],
    ["unknown single letter", { ...makeMcqSingle(1), correct: "e" }],
    ["empty true/false", makeTrueFalse(1, [])],
    ["two-statement true/false", makeTrueFalse(1, [true, false])],
    ["non-boolean true/false", { ...makeTrueFalse(1), statements: [{ text: "Pernyataan 1", answer: "B" }] }]
  ])("flags a malformed legacy key: %s", (_, question) => {
    const resolved = resolveAnswerKey([question as unknown as Question])
    expect(invalidQuestionNumbers(resolved)).toEqual([1])
    expect(formatAnswerKey(resolved[0]!)).toBe("")
  })
})

describe("correctionReducer", () => {
  const run = (key: Array<AnswerKeyEntry>, ...actions: Array<CorrectionAction>) =>
    actions.reduce((state, action) => correctionReducer(state, action), makeInitialState(key))
  const toggle = (letter: Answer): CorrectionAction => ({ type: "TOGGLE_MULTI_ANSWER", questionIndex: 0, letter })
  const mark = (statementIndex: number, value: boolean): CorrectionAction => ({
    type: "SET_TRUE_FALSE_ANSWER",
    questionIndex: 0,
    statementIndex,
    value
  })
  const set = (questionIndex: number, answer: Answer = "a"): CorrectionAction => ({
    type: "SET_ANSWER",
    questionIndex,
    answer: single(answer)
  })
  const next: CorrectionAction = { type: "NEXT_STUDENT" }

  it.each([
    [[toggle("c"), toggle("a")], multi("a", "c")],
    [[toggle("c"), toggle("a"), toggle("a"), toggle("c")], null]
  ])("toggles multi-select letters (%#)", (actions, expected) => {
    expect(run([multiKey(["a", "c"])], ...actions).currentAnswers[0]).toEqual(expected)
  })

  it.each([
    [[mark(0, true), mark(1, false)], tf(true, false, null)],
    [[mark(0, true), mark(1, false), mark(1, false)], tf(true, null, null)],
    [[mark(0, true), mark(0, true)], null]
  ])("marks and unmarks true/false statements (%#)", (actions, expected) => {
    expect(run([tfKey], ...actions).currentAnswers[0]).toEqual(expected)
  })

  it("appends scored students to the rekap and keeps it across resets", () => {
    const state = run(
      singleKeys(4),
      { type: "SET_STUDENT_NAME", name: "Budi" },
      set(1),
      next,
      set(0),
      set(1),
      set(2),
      set(3),
      next,
      set(0, "b"),
      { type: "RESET" }
    )
    expect(state.rekapList).toMatchObject([
      { name: "Budi", correct: 1, score: 25 },
      { name: "Murid 2", correct: 4, score: 100 }
    ])
    expect(state.studentNumber).toBe(3)
    expect(state.currentAnswers).toEqual([null, null, null, null])
  })
})
