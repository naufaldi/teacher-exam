import type {
  AnswerLetter,
  CreateQuestionInput,
  Question,
  QuestionType,
  UpdateQuestionInput
} from "@teacher-exam/shared"
import { MCQ_OPTION_LETTERS as LETTERS, repairMatematikaLatexInText } from "@teacher-exam/shared"
import { Match } from "effect"
import { useState } from "react"
import { matchQuestion } from "../../lib/question-render.js"

export { LETTERS }

export const MATH_INSERTS = [
  { label: "×", snippet: " $\\times$ ", ariaLabel: "Sisipkan kali" },
  { label: "÷", snippet: " $\\div$ ", ariaLabel: "Sisipkan bagi" },
  { label: "√", snippet: " $\\sqrt{}$ ", ariaLabel: "Sisipkan akar" },
  { label: "pecahan", snippet: " $\\frac{}{}$ ", ariaLabel: "Sisipkan pecahan" },
  { label: "pangkat", snippet: " $^{}$ ", ariaLabel: "Sisipkan pangkat" }
] as const

export function insertSnippet(
  textarea: HTMLTextAreaElement,
  current: string,
  snippet: string
): { next: string; cursor: number } {
  const start = textarea.selectionStart
  const end = textarea.selectionEnd
  const next = current.slice(0, start) + snippet + current.slice(end)
  const cursorOffset = snippet.includes("{}") ? snippet.indexOf("{}") + 1 : snippet.length
  return { next, cursor: start + cursorOffset }
}

function applyMatematikaTextRepair(text: string): string {
  const s = text.trim()
  return repairMatematikaLatexInText(/^\$[A-Za-zÀ-ÿ]/.test(s) ? s.replace(/^\$+/, "") : s)
}

export function getPreviewText(raw: string, isMatematika: boolean): string {
  return isMatematika ? applyMatematikaTextRepair(raw) : raw
}

type Statement = { text: string; answer: boolean }

/** Editable content of any question type, shared by the teacher and admin editors. */
export type QuestionDraft = {
  type: QuestionType
  text: string
  options: Record<AnswerLetter, string>
  correct: ReadonlyArray<AnswerLetter>
  statements: ReadonlyArray<Statement>
}

const blank = (type: QuestionType, text = "", options = { a: "", b: "", c: "", d: "" }): QuestionDraft => ({
  type,
  text,
  options,
  correct: type === "mcq_single" ? ["a"] : [],
  statements: type === "true_false" ? [0, 1, 2].map(() => ({ text: "", answer: true })) : []
})

/** Draft holding the content of `question`. */
export function draftOf(question: Question): QuestionDraft {
  const base = { ...blank(question._tag, question.text), statements: [] }
  return matchQuestion<QuestionDraft>(question, {
    mcq_single: ({ correct, options }) => ({ ...base, options: { ...options }, correct: [correct] }),
    mcq_multi: ({ correct, options }) => ({ ...base, options: { ...options }, correct: [...correct] }),
    true_false: ({ statements }) => ({ ...base, statements: statements.map((s) => ({ ...s })) })
  })
}

/** Content of a draft in the shape the API accepts. */
export function draftContent({ correct, options, statements, text, type }: QuestionDraft): CreateQuestionInput {
  return Match.value(type).pipe(
    Match.when("mcq_single", () => ({ _tag: "mcq_single" as const, text, options, correct: correct[0] ?? "a" })),
    Match.when("mcq_multi", () => ({ _tag: "mcq_multi" as const, text, options, correct })),
    Match.when("true_false", () => ({ _tag: "true_false" as const, text, statements })),
    Match.exhaustive
  )
}

/** True when every visible field is filled and the number of keys is within range. */
export function isFilled({ correct, options, statements, text, type }: QuestionDraft, minKeys = 1, maxKeys = 4) {
  const fields = type === "true_false" ? statements.map((s) => s.text) : LETTERS.map((l) => options[l])
  const keysOk = type === "true_false" || (correct.length >= minKeys && correct.length <= maxKeys)
  return keysOk && [text, ...fields].every((field) => field.trim() !== "")
}

/** Teacher editor rules: two or three keys for multiple answers, at least three statements. */
export function isValidDraft(draft: QuestionDraft): boolean {
  if (draft.type === "true_false") return draft.statements.length >= 3 && isFilled(draft)
  return draft.type === "mcq_multi" ? isFilled(draft, 2, 3) : isFilled(draft)
}

/** `question` with the draft's content applied. */
export const buildUpdated = (question: Question, draft: QuestionDraft) =>
  ({ ...question, ...draftContent(draft) }) as Question

/** Changed content fields between two versions of a question, or null when nothing changed. */
export function questionDiff(original: Question, updated: Question): UpdateQuestionInput | null {
  const before: Record<string, unknown> = draftContent(draftOf(original))
  const changed = Object.entries(draftContent(draftOf(updated)))
    .filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field]))
  return changed.length === 0 ? null : { _tag: updated._tag, ...Object.fromEntries(changed) } as UpdateQuestionInput
}

/** Draft state and the edits both question editors offer. */
export function useQuestionDraft(question: Question) {
  const [draft, setDraft] = useState(() => draftOf(question))
  const update = (change: (prev: QuestionDraft) => Partial<QuestionDraft>) =>
    setDraft((prev) => ({ ...prev, ...change(prev) }))
  return {
    draft,
    setText: (text: string) => update(() => ({ text })),
    setOption: (letter: AnswerLetter, text: string) =>
      update(({ options }) => ({ options: { ...options, [letter]: text } })),
    toggleKey: (letter: AnswerLetter) =>
      update(({ correct, type }) => ({
        correct: type === "mcq_single"
          ? [letter]
          : correct.includes(letter)
          ? correct.filter((l) => l !== letter)
          : [...correct, letter]
      })),
    setStatement: (index: number, patch: Partial<Statement>) =>
      update(({ statements }) => ({ statements: statements.map((s, i) => (i === index ? { ...s, ...patch } : s)) })),
    switchType: (type: QuestionType) => update(({ options, text }) => blank(type, text, { ...options }))
  }
}
