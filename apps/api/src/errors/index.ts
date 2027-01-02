import { Data } from "effect"
import { AiGenerationError } from "./AiGenerationError.js"

export class ExamNotFoundError extends Data.TaggedError("ExamNotFoundError")<{
  examId: string
}> {}

export type { AiFailureKind } from "./AiGenerationError.js"
export { AiGenerationError }
