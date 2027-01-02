import type { Question } from "@teacher-exam/shared"
import { BankQuestionReadonlyBody } from "../bank/bank-question-readonly-body.js"

/** Read-only question list of the sheet preview dialog, loaded on demand with KaTeX. */
export function SheetPreviewQuestions({ questions }: { questions: ReadonlyArray<Question> }) {
  return (
    <div className="space-y-6 flex-1 overflow-y-auto">
      {questions.map((question) => (
        <div key={question.id} className="rounded-md border border-border-default p-4">
          <p className="text-caption font-semibold text-text-tertiary mb-2">
            Soal {question.number}
          </p>
          <BankQuestionReadonlyBody question={question} />
        </div>
      ))}
    </div>
  )
}
