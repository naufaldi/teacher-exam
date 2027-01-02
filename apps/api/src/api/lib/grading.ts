import type { Question, QuestionResult, ResultsStats } from "@teacher-exam/shared"
import { Match } from "effect"

const PASSING_THRESHOLD = 70

const sameAnswers = (given: unknown, key: ReadonlyArray<unknown>) =>
  Array.isArray(given) && given.length === key.length && key.every((value, i) => given[i] === value)

function isCorrect(question: Question, raw: unknown): boolean {
  if (raw === null || typeof raw !== "object") return false
  const { _tag, answer, answers } = raw as Record<string, unknown>
  if (_tag !== question._tag) return false
  return Match.value(question).pipe(
    Match.tag("mcq_single", (q) => answer === q.correct),
    Match.tag("mcq_multi", (q) => Array.isArray(answers) && sameAnswers([...answers].sort(), [...q.correct].sort())),
    Match.tag("true_false", (q) => sameAnswers(answers, q.statements.map((s) => s.answer))),
    Match.exhaustive
  )
}

/** Scores one student's stored answers against the questions, in the given order. */
export function gradeAnswers(questions: ReadonlyArray<Question>, stored: unknown) {
  const given = (stored ?? {}) as Record<string, unknown>
  const answers = questions.map((q): QuestionResult => ({
    questionId: q.id,
    number: q.number,
    type: q._tag,
    isCorrect: isCorrect(q, given[q.id])
  }))
  const correctCount = answers.filter((a) => a.isCorrect).length
  const totalCount = answers.length
  return {
    answers,
    correctCount,
    totalCount,
    score: totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0
  }
}

/** Rounded mean of the scores, or 0 when there are none. */
export const averageScore = (scores: ReadonlyArray<number>) =>
  scores.length === 0 ? 0 : Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)

/** Summary statistics for the results of one session. */
export function computeStats(results: ReadonlyArray<{ score: number }>): ResultsStats {
  const scores = results.map((r) => r.score)
  return {
    participantCount: scores.length,
    averageScore: averageScore(scores),
    highestScore: scores.length > 0 ? Math.max(...scores) : 0,
    lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
    passingCount: scores.filter((s) => s >= PASSING_THRESHOLD).length,
    passingThreshold: PASSING_THRESHOLD
  }
}
