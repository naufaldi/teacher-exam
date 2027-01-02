import {
  type ExamWithQuestions,
  ExamWithQuestionsSchema,
  type GenerateExamInput,
  GenerateJobStartedSchema
} from "@teacher-exam/shared"
import { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { apiFetchEither, decodeEither, jsonBody } from "./core.js"

export type GenerateApiResult =
  | { readonly kind: "sync"; readonly exam: ExamWithQuestions }
  | { readonly kind: "async"; readonly examId: string; readonly jobId: string }

function decodeGenerated(body: unknown): Either.Either<GenerateApiResult, ApiClientFailure> {
  if (typeof body === "object" && body !== null && "jobId" in body && "examId" in body && !("questions" in body)) {
    return Either.map(
      decodeEither(GenerateJobStartedSchema, body),
      ({ examId, jobId }) => ({ kind: "async", examId, jobId })
    )
  }
  return Either.map(decodeEither(ExamWithQuestionsSchema, body), (exam) => ({ kind: "sync", exam }))
}

export const aiApi = {
  generate: async (input: GenerateExamInput): Promise<Either.Either<GenerateApiResult, ApiClientFailure>> =>
    Either.flatMap(
      await apiFetchEither<unknown>("/ai/generate", jsonBody("POST", input)),
      (body) => decodeGenerated(body)
    )
}
