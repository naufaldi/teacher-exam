import { GeneratedQuestionSchema } from "@teacher-exam/shared"
import { Schema } from "effect"

export const GeneratedQuestionsBatchSchema = Schema.Struct({
  questions: Schema.Array(GeneratedQuestionSchema)
})
