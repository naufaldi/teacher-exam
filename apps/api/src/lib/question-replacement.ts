import type { exams, questions } from "@teacher-exam/db"
import {
  type GeneratedQuestion,
  normalizeExamType,
  type Question,
  type QuestionDifficulty,
  type QuestionType,
  type RegenerateQuestionInput,
  resolveExamSubjectLabel
} from "@teacher-exam/shared"
import { convertGeneratedToQuestion } from "./ai-generate-mappers"
import type { ExamGrounding } from "./exam-grounding"
import { validateGeneratedQuestionLatex } from "./latex-validator"
import { normalizeGeneratedQuestionLatexFields } from "./normalize-matematika-latex.js"
import { buildRegeneratePrompt } from "./prompt"
import { questionToRow } from "./question-mapper"
import { applyQualityFindings, checkReplacementQuality } from "./question-quality-checks"
import { snapshotOf, withSnapshot } from "./question-snapshot"
import { supportsFigures } from "./should-validate-latex"
import { citeQuestionSourcePage } from "./source-page"

type ExamRow = typeof exams.$inferSelect
type QuestionRow = typeof questions.$inferSelect

const LEVELS: ReadonlyArray<QuestionDifficulty> = ["mudah", "sedang", "sulit"]
const isLevel = (value: string | null): value is QuestionDifficulty => LEVELS.includes(value as QuestionDifficulty)

function targetDifficulty(original: Question, exam: ExamRow, input: RegenerateQuestionInput): QuestionDifficulty {
  const current = isLevel(original.difficulty)
    ? original.difficulty
    : isLevel(exam.difficulty)
    ? exam.difficulty
    : "sedang"
  const step = input.direction === "easier" ? -1 : input.direction === "harder" ? 1 : 0
  return LEVELS[Math.min(2, Math.max(0, LEVELS.indexOf(current) + step))] ?? current
}

/** Plans a replacement: the prompt to send and how to turn the reply into stored columns. */
export function planReplacement(args: {
  exam: ExamRow
  row: QuestionRow
  original: Question
  siblings: ReadonlyArray<Question>
  grounding: ExamGrounding
  input: RegenerateQuestionInput
}) {
  const { exam, grounding, input, original, row } = args
  const subjectLabel = resolveExamSubjectLabel({ subject: exam.subject, subjectLabel: exam.subjectLabel })
  const isMath = supportsFigures(exam.subject ?? undefined, subjectLabel)
  const type: QuestionType = input.type ?? original.intendedType ?? original._tag
  const topic = original.topic ?? exam.topics[0] ?? subjectLabel
  const difficulty = targetDifficulty(original, exam, input)
  const isPlaceholder = original.generationFailed === true
  const rank = (q: Question) => (q.topic === topic ? 0 : 1000) + Math.abs(q.number - original.number)
  const siblings = args.siblings.filter((q) => q.generationFailed !== true).sort((a, b) => rank(a) - rank(b))

  const prompt = buildRegeneratePrompt({
    grade: exam.grade,
    subjectLabel,
    ...(exam.subject !== null ? { examSubject: exam.subject } : {}),
    topic,
    difficulty,
    siblingTexts: siblings.map((q) => q._tag === "true_false" ? q.statements.map((s) => s.text).join(" ") : q.text),
    hint: input.hint,
    curriculumText: grounding.material,
    sourceMode: grounding.mode,
    type,
    original: isPlaceholder ? undefined : original,
    direction: isPlaceholder ? undefined : input.direction,
    examType: normalizeExamType(exam.examType),
    classContext: exam.classContext
  })

  const toQuestion = (reply: GeneratedQuestion) => {
    const generated = { ...(isMath ? normalizeGeneratedQuestionLatexFields(reply) : reply), topic, difficulty }
    const converted = convertGeneratedToQuestion(
      generated,
      {
        id: row.id,
        examId: row.examId,
        number: row.number,
        status: exam.reviewMode === "fast" ? "accepted" : "pending",
        createdAt: new Date(original.createdAt)
      },
      isMath ? validateGeneratedQuestionLatex(generated) : { _tag: "valid" }
    )
    return citeQuestionSourcePage(
      applyQualityFindings(converted, checkReplacementQuality(converted, siblings)),
      grounding.material
    )
  }

  const toColumns = (next: Question) => {
    const columns = questionToRow(next)
    return {
      ...columns,
      payload: withSnapshot(columns.payload, isPlaceholder ? undefined : snapshotOf(row)),
      text: next.text,
      status: next.status,
      topic: next.topic,
      difficulty: next.difficulty,
      validationStatus: next.validationStatus,
      validationReason: next.validationReason
    }
  }

  return {
    type,
    request: { ...prompt, expectedCount: 1, figures: isMath, operation: "regenerate" as const },
    toQuestion,
    toColumns
  }
}
